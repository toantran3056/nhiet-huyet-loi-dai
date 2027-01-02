import type {
  AiDifficulty,
  MatchConfig,
  MatchMode,
  MatchRoundOption,
  OpponentKind,
  TeamSizeOption,
} from '../game/flow';
import { getOpponentVariant } from '../game/flow';
import { t } from '../i18n';
import { getBalanceSetting } from '../game/balanceSettings';
import { DEFAULT_CHARACTER_ID, isCharacterSelectable } from '../sim/characters';
import { TLC_TEAM_SIZE } from '../sim/config';
import { fitPanel, keepPanelsFitted } from './fitPanel';
import { createCharacterInfoPanel } from './characterInfoPanel';
import { createBotCharSelect, createCharacterPicker } from './CharacterPicker';
import { createTamLoSubSkillPicker } from './TamLoSubSkillPicker';
import { defaultTamLoSubSkills, normalizeTamLoSubSkills } from '../sim/tamLo/subSkills';
import type { CharacterVariant } from '../render/character';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { createTeamLobbyPanel, type TeamLobbyPanelHandle } from './TeamLobbyPanel';
import type { UiAudioController } from './uiAudio';
import { bindUiHoverAudio } from './uiAudio';

export interface SelectScreenOptions {
  readonly initialConfig: MatchConfig;
  readonly uiAudio: UiAudioController;
  readonly onConfigChange: (config: MatchConfig) => void;
  readonly onVariantChange?: (variant: CharacterVariant) => void;
  readonly onRotateDrag?: (deltaX: number) => void;
  readonly onPreviewSkill: () => void;
  readonly onBack: () => void;
  readonly onEnterMatch: (config: MatchConfig) => void;
}

export interface SelectScreenHandle {
  mount(container: HTMLElement): void;
  setSkillPlaying(playing: boolean): void;
  getStageElement(): HTMLElement | null;
  unmount(): void;
}

/**
 * Character Select screen:
 * - Left: playable Thương Khách + 3 locked "Sắp ra mắt" slots
 * - Center: clear drag-to-rotate 3D showcase + "Xem thử chiêu" button
 * - Right: hero details, Phong Lôi + kẹp mechanic guide, variant (Chàm/Đỏ), rounds (1/3/5), opponent (Máy / Người nộm luyện tập), AI difficulty, potions toggle
 */
export function createSelectScreen(opts: SelectScreenOptions): SelectScreenHandle {
  let root: HTMLDivElement | null = null;
  let stageEl: HTMLDivElement | null = null;
  let previewBtn: HTMLButtonElement | null = null;
  let teamLobby: TeamLobbyPanelHandle | null = null;
  let currentConfig: MatchConfig = {
    ...opts.initialConfig,
    blueAiDifficulties: [...opts.initialConfig.blueAiDifficulties],
    redAiDifficulties: [...opts.initialConfig.redAiDifficulties],
    blueBotCharacters: [...opts.initialConfig.blueBotCharacters],
    redBotCharacters: [...opts.initialConfig.redBotCharacters],
  };
  const cleanups: Array<() => void> = [];
  let refit: () => void = () => undefined;

  const updateCfg = (patch: Partial<MatchConfig>): void => {
    currentConfig = { ...currentConfig, ...patch };
    opts.onConfigChange(currentConfig);
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;

      root = document.createElement('div');
      root.className = `${styles.overlayRoot ?? ''} ${styles.selectLayout ?? ''}`;
      root.dataset.testid = 'select-screen';

      // Top Header (Title + Mode Switcher: Đấu đơn / Đấu đội)
      const header = document.createElement('div');
      header.className = styles.selectHeader ?? '';
      const headingBox = document.createElement('div');
      headingBox.className = `${styles.selectHeadingBox ?? ''} ${styles.overlayInteractive ?? ''}`;
      const heading = document.createElement('h1');
      heading.className = styles.selectHeading ?? '';
      heading.textContent = t('select.heading');
      headingBox.appendChild(heading);

      const modeWrap = document.createElement('div');
      modeWrap.className = `${styles.modeSwitchWrap ?? ''} ${styles.overlayInteractive ?? ''}`;
      modeWrap.dataset.testid = 'mode-selector';

      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.dataset.testid = 'mode-solo';
      soloBtn.textContent = `${t('select.modeArenaGroup')} · ${t('select.modeSolo')}`;

      const teamBtn = document.createElement('button');
      teamBtn.type = 'button';
      teamBtn.dataset.testid = 'mode-team';
      teamBtn.textContent = `${t('select.modeArenaGroup')} · ${t('select.modeTeam')}`;

      const tlcBtn = document.createElement('button');
      tlcBtn.type = 'button';
      tlcBtn.dataset.testid = 'mode-the-luc-chien';
      tlcBtn.textContent = t('select.modeTheLucChien');

      const tamLoBtn = document.createElement('button');
      tamLoBtn.type = 'button';
      tamLoBtn.dataset.testid = 'mode-tam-lo';
      tamLoBtn.textContent = t('select.modeTamLo');

      modeWrap.append(soloBtn, teamBtn, tlcBtn, tamLoBtn);
      header.append(headingBox, modeWrap);

      // Left Panel: Character Roster
      const leftPanel = document.createElement('div');
      leftPanel.className = `${styles.scrollCard ?? ''} ${styles.selectLeftPanel ?? ''} ${styles.overlayInteractive ?? ''}`;
      attachCloudCorners(leftPanel);

      const rosterTitle = document.createElement('h2');
      rosterTitle.className = styles.sectionTitle ?? '';
      rosterTitle.textContent = t('select.rosterTitle');

      // Assigned once the right-hand info panel exists (picker click paints it).
      let paintCharInfo: (id: string) => void = () => undefined;
      const picker = createCharacterPicker({
        selectedId: currentConfig.playerCharacter ?? DEFAULT_CHARACTER_ID,
        isSelectable: isCharacterSelectable,
        onPick: (id) => {
          opts.uiAudio.playClick();
          updateCfg({ playerCharacter: id });
          paintCharInfo(id);
          teamLobby?.refreshCharacters();
        },
      });
      const rosterGrid = picker.element;
      rosterGrid.dataset.testid = 'char-picker';

      leftPanel.append(rosterTitle, rosterGrid);

      // Center Stage: Orbit 3D preview stage & Skill Preview button
      const centerStage = document.createElement('div');
      centerStage.className = styles.selectCenterStage ?? '';
      centerStage.dataset.testid = 'select-3d-stage';
      stageEl = centerStage;

      if (opts.onRotateDrag) {
        const rotateFn = opts.onRotateDrag;
        let dragging = false;
        let lastX = 0;
        const onPointerDown = (e: PointerEvent) => {
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest?.('button') || targetEl?.closest?.('[data-testid="team-lobby"]')) {
            return;
          }
          dragging = true;
          lastX = e.clientX;
        };
        const onPointerMove = (e: PointerEvent) => {
          if (!dragging) return;
          if ((e.buttons & 1) === 0 && (e.buttons & 2) === 0) {
            dragging = false;
            return;
          }
          const dx = e.clientX - lastX;
          lastX = e.clientX;
          rotateFn(dx);
        };
        const onPointerUp = () => {
          dragging = false;
        };
        centerStage.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerUp);
        cleanups.push(() => {
          centerStage.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
          window.removeEventListener('pointercancel', onPointerUp);
        });
      }

      const stageBar = document.createElement('div');
      stageBar.className = styles.stageControls ?? '';
      const dragHint = document.createElement('span');
      dragHint.textContent = t('select.dragHint');

      previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = styles.btnJade ?? '';
      previewBtn.dataset.testid = 'btn-preview-skill';
      previewBtn.textContent = t('select.previewSkill');
      const onPreviewClick = () => {
        opts.uiAudio.playClick();
        opts.onPreviewSkill();
      };
      previewBtn.addEventListener('click', onPreviewClick);
      cleanups.push(
        bindUiHoverAudio(previewBtn, opts.uiAudio),
        () => previewBtn?.removeEventListener('click', onPreviewClick)
      );

      teamLobby = createTeamLobbyPanel({
        uiAudio: opts.uiAudio,
        initialTeamSize: currentConfig.teamSize,
        initialBlueAiDifficulties: currentConfig.blueAiDifficulties,
        initialRedAiDifficulties: currentConfig.redAiDifficulties,
        initialBlueBotCharacters: currentConfig.blueBotCharacters,
        initialRedBotCharacters: currentConfig.redBotCharacters,
        isSpectating: () => currentConfig.spectate === true,
        getPlayerCharacter: () => currentConfig.playerCharacter ?? DEFAULT_CHARACTER_ID,
        onBlueSlotCharacterChange: (slotIdx, id) => {
          const next = [...currentConfig.blueBotCharacters];
          next[slotIdx] = id;
          updateCfg({ blueBotCharacters: next });
        },
        onRedSlotCharacterChange: (slotIdx, id) => {
          const next = [...currentConfig.redBotCharacters];
          next[slotIdx] = id;
          updateCfg({ redBotCharacters: next });
        },
        onTeamSizeChange: (size: TeamSizeOption) => {
          updateCfg({ teamSize: size });
        },
        onBlueSlotDifficultyChange: (slotIdx, diff) => {
          const next = [...currentConfig.blueAiDifficulties];
          next[slotIdx] = diff;
          updateCfg({ blueAiDifficulties: next });
        },
        onRedSlotDifficultyChange: (slotIdx, diff) => {
          const next = [...currentConfig.redAiDifficulties];
          next[slotIdx] = diff;
          updateCfg({ redAiDifficulties: next });
        },
      });
      cleanups.push(() => {
        teamLobby?.dispose();
        teamLobby = null;
      });

      stageBar.append(dragHint, previewBtn);
      centerStage.append(teamLobby.root, stageBar);

      // Right Panel: Details & Match Config
      const rightPanel = document.createElement('div');
      rightPanel.className = `${styles.scrollCard ?? ''} ${styles.selectRightPanel ?? ''} ${styles.overlayInteractive ?? ''}`;
      attachCloudCorners(rightPanel);

      const charInfo = createCharacterInfoPanel();
      cleanups.push(() => charInfo.dispose());
      paintCharInfo = (id: string): void => {
        charInfo.paint(id, getBalanceSetting(), currentConfig.mode === 'tamLo' ? 'tamLo' : undefined);
      };
      paintCharInfo(currentConfig.playerCharacter ?? DEFAULT_CHARACTER_ID);

      // Opponent character (Đấu đơn): compact text dropdown.
      const oppCharGroup = document.createElement('div');
      oppCharGroup.className = styles.optionGroup ?? '';
      oppCharGroup.dataset.testid = 'opponent-char-group';
      const oppCharHdr = document.createElement('div');
      oppCharHdr.className = styles.optionLabelRow ?? '';
      oppCharHdr.textContent = t('select.opponentCharLabel');
      const oppCharSel = createBotCharSelect({
        selectedId: currentConfig.opponentCharacter ?? DEFAULT_CHARACTER_ID,
        isSelectable: isCharacterSelectable,
        onPick: (id) => {
          opts.uiAudio.playClick();
          updateCfg({ opponentCharacter: id });
        },
        testId: 'opponent-char',
      });
      oppCharSel.className = `${oppCharSel.className} ${styles.botCharSelectWide ?? ''}`;
      oppCharGroup.append(oppCharHdr, oppCharSel);

      // 106: the character's skills and the match options each get the whole panel, so neither needs a scrollbar.
      const optionsPane = document.createElement('div');
      optionsPane.className = styles.selectPane ?? '';
      const tabRow = document.createElement('div');
      tabRow.className = styles.selectTabs ?? '';
      tabRow.dataset.nofit = '';
      const tabBtns = (['info', 'options'] as const).map((tab) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.testid = `select-tab-${tab}`;
        b.textContent = t(tab === 'info' ? 'select.skillLabel' : 'select.matchOptions');
        const fn = () => {
          opts.uiAudio.playClick();
          showTab(tab);
        };
        b.addEventListener('click', fn);
        cleanups.push(bindUiHoverAudio(b, opts.uiAudio), () => b.removeEventListener('click', fn));
        tabRow.appendChild(b);
        return b;
      });
      const showTab = (tab: 'info' | 'options'): void => {
        tabBtns.forEach((b, i) => {
          const isOn = (i === 0) === (tab === 'info');
          b.className = `${styles.selectTab ?? ''} ${isOn ? (styles.selectTabActive ?? '') : ''}`;
          b.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        });
        charInfo.element.style.display = tab === 'info' ? '' : 'none';
        optionsPane.style.display = tab === 'info' ? 'none' : '';
        refit();
      };

      // Rounds 1 / 3 / 5
      const roundsGroup = document.createElement('div');
      roundsGroup.className = styles.optionGroup ?? '';
      const roundsHdr = document.createElement('div');
      roundsHdr.className = styles.optionLabelRow ?? '';
      roundsHdr.textContent = t('select.roundsLabel');
      const roundsRow = document.createElement('div');
      roundsRow.className = styles.segmentedRow ?? '';
      const roundOpts: readonly MatchRoundOption[] = [1, 3, 5];
      const roundBtns = new Map<MatchRoundOption, HTMLButtonElement>();
      const syncRoundsUi = (r: MatchRoundOption) => {
        for (const [val, b] of roundBtns) {
          b.className = `${styles.segBtn ?? ''} ${val === r ? (styles.segBtnActive ?? '') : ''}`;
        }
      };
      for (const rVal of roundOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.testid = `rounds-${rVal}`;
        b.textContent = t('select.roundsValue', { n: rVal });
        const fn = () => {
          opts.uiAudio.playClick();
          updateCfg({ rounds: rVal });
          syncRoundsUi(rVal);
        };
        b.addEventListener('click', fn);
        cleanups.push(
          bindUiHoverAudio(b, opts.uiAudio),
          () => b.removeEventListener('click', fn)
        );
        roundBtns.set(rVal, b);
        roundsRow.appendChild(b);
      }
      syncRoundsUi(currentConfig.rounds);
      roundsGroup.append(roundsHdr, roundsRow);

      // Opponent selector (Máy / Người nộm luyện tập)
      const oppGroup = document.createElement('div');
      oppGroup.className = styles.optionGroup ?? '';
      const oppHdr = document.createElement('div');
      oppHdr.className = styles.optionLabelRow ?? '';
      oppHdr.textContent = t('select.opponentLabel');
      const oppRow = document.createElement('div');
      oppRow.className = styles.segmentedRow ?? '';

      const oppAiBtn = document.createElement('button');
      oppAiBtn.type = 'button';
      oppAiBtn.dataset.testid = 'opponent-ai';
      oppAiBtn.textContent = t('select.opponentAi');

      const oppDummyBtn = document.createElement('button');
      oppDummyBtn.type = 'button';
      oppDummyBtn.dataset.testid = 'opponent-dummy';
      oppDummyBtn.textContent = t('select.opponentDummy');

      oppRow.append(oppAiBtn, oppDummyBtn);
      oppGroup.append(oppHdr, oppRow);

      // AI Difficulty (Dễ / Thường / Khó, mặc định Thường)
      const diffGroup = document.createElement('div');
      diffGroup.className = styles.optionGroup ?? '';
      diffGroup.dataset.testid = 'ai-difficulty-group';
      const diffHdr = document.createElement('div');
      diffHdr.className = styles.optionLabelRow ?? '';
      const diffLabel = document.createElement('span');
      diffLabel.textContent = t('select.difficultyLabel');
      diffHdr.append(diffLabel);

      const diffRow = document.createElement('div');
      diffRow.className = styles.segmentedRow ?? '';
      const diffDefs: ReadonlyArray<readonly [AiDifficulty, string]> = [
        ['easy', 'select.diffEasy'],
        ['normal', 'select.diffNormal'],
        ['hard', 'select.diffHard'],
      ];
      const diffBtns = new Map<AiDifficulty, HTMLButtonElement>();
      const syncDiffUi = (d: AiDifficulty) => {
        for (const [val, b] of diffBtns) {
          b.className = `${styles.segBtn ?? ''} ${val === d ? (styles.segBtnActive ?? '') : ''}`;
        }
      };
      for (const [dVal, dKey] of diffDefs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.testid = `diff-${dVal}`;
        b.textContent = t(dKey);
        const fn = () => {
          opts.uiAudio.playClick();
          updateCfg({ aiDifficulty: dVal });
          syncDiffUi(dVal);
        };
        b.addEventListener('click', fn);
        cleanups.push(
          bindUiHoverAudio(b, opts.uiAudio),
          () => b.removeEventListener('click', fn)
        );
        diffBtns.set(dVal, b);
        diffRow.appendChild(b);
      }
      syncDiffUi(currentConfig.aiDifficulty);
      diffGroup.append(diffHdr, diffRow);

      // Opponent potions toggle (only for Người nộm luyện tập)
      const potRow = document.createElement('div');
      potRow.className = styles.toggleRow ?? '';
      potRow.dataset.testid = 'dummy-potions-row';
      const potLabel = document.createElement('span');
      potLabel.style.fontSize = '0.78rem';
      potLabel.style.fontWeight = '700';
      potLabel.textContent = t('select.opponentPotions');
      const potBtn = document.createElement('button');
      potBtn.type = 'button';
      potBtn.dataset.testid = 'toggle-opponent-potions';
      const syncPotUi = (on: boolean) => {
        potBtn.textContent = t(on ? 'select.on' : 'select.off');
        potBtn.className = `${styles.toggleBtn ?? ''} ${on ? (styles.toggleBtnOn ?? '') : ''}`;
        potBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      };
      syncPotUi(currentConfig.opponentPotions);
      const onPotClick = () => {
        opts.uiAudio.playClick();
        const next = !currentConfig.opponentPotions;
        updateCfg({ opponentPotions: next });
        syncPotUi(next);
      };
      potBtn.addEventListener('click', onPotClick);
      cleanups.push(
        bindUiHoverAudio(potBtn, opts.uiAudio),
        () => potBtn.removeEventListener('click', onPotClick)
      );
      potRow.append(potLabel, potBtn);

      // 99: play, or watch a match where bots control every fighter (all offline modes).
      const roleGroup = document.createElement('div');
      roleGroup.className = styles.optionGroup ?? '';
      roleGroup.dataset.testid = 'role-group';
      const roleHdr = document.createElement('div');
      roleHdr.className = styles.optionLabelRow ?? '';
      roleHdr.textContent = t('spectate.roleLabel');
      const roleRow = document.createElement('div');
      roleRow.className = styles.segmentedRow ?? '';
      const roleBtns = ([false, true] as const).map((watching) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.testid = watching ? 'role-spectate' : 'role-play';
        b.textContent = t(watching ? 'spectate.roleWatch' : 'spectate.rolePlay');
        const fn = () => {
          opts.uiAudio.playClick();
          if ((currentConfig.spectate === true) === watching) return;
          updateCfg({ spectate: watching });
          teamLobby?.refreshCharacters();
          syncModeUi(currentConfig.mode);
        };
        b.addEventListener('click', fn);
        cleanups.push(bindUiHoverAudio(b, opts.uiAudio), () => b.removeEventListener('click', fn));
        roleRow.appendChild(b);
        return b;
      });
      const roleNote = document.createElement('div');
      roleNote.className = styles.tlcInfoBox ?? '';
      roleGroup.append(roleHdr, roleRow, roleNote);

      const enterBtn = document.createElement('button');
      const syncRoleUi = () => {
        const watching = currentConfig.spectate === true;
        roleBtns.forEach((b, i) => {
          const isOn = (i === 1) === watching;
          b.className = `${styles.segBtn ?? ''} ${isOn ? (styles.segBtnActive ?? '') : ''}`;
          b.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        });
        const arena = currentConfig.mode === 'solo' || currentConfig.mode === 'team';
        roleNote.style.display = watching ? 'block' : 'none';
        roleNote.textContent = t(arena ? 'spectate.noteArena' : 'spectate.noteFaction');
        enterBtn.textContent = t(watching ? 'spectate.enter' : 'select.enterMatch');
      };

      const syncOpponentUi = (kind: OpponentKind) => {
        oppAiBtn.className = `${styles.segBtn ?? ''} ${kind === 'ai' ? (styles.segBtnActive ?? '') : ''}`;
        oppDummyBtn.className = `${styles.segBtn ?? ''} ${kind === 'dummy' ? (styles.segBtnActive ?? '') : ''}`;
        if (currentConfig.spectate) {
          // Thế Lực Chiến mixes its own bot levels.
          diffGroup.style.display = currentConfig.mode === 'theLucChien' ? 'none' : 'flex';
          potRow.style.display = 'none';
        } else if (currentConfig.mode === 'solo') {
          diffGroup.style.display = kind === 'ai' ? 'flex' : 'none';
          potRow.style.display = kind === 'dummy' ? 'flex' : 'none';
        } else if (currentConfig.mode === 'tamLo') {
          diffGroup.style.display = 'flex';
          potRow.style.display = 'none';
        } else {
          diffGroup.style.display = 'none';
          potRow.style.display = 'none';
        }
      };

      const tlcGroup = document.createElement('div');
      tlcGroup.className = styles.optionGroup ?? '';
      tlcGroup.dataset.testid = 'tlc-options-group';
      const tlcTeamHdr = document.createElement('div');
      tlcTeamHdr.className = styles.optionLabelRow ?? '';
      tlcTeamHdr.textContent = t('select.tlcTeamLabel');
      const tlcTeamRow = document.createElement('div');
      tlcTeamRow.className = styles.segmentedRow ?? '';
      const tlcBlueBtn = document.createElement('button');
      tlcBlueBtn.type = 'button';
      tlcBlueBtn.dataset.testid = 'tlc-team-blue';
      tlcBlueBtn.textContent = t('select.tlcTeamBlue');
      const tlcRedBtn = document.createElement('button');
      tlcRedBtn.type = 'button';
      tlcRedBtn.dataset.testid = 'tlc-team-red';
      tlcRedBtn.textContent = t('select.tlcTeamRed');
      const tlcInfo = document.createElement('div');
      tlcInfo.className = styles.tlcInfoBox ?? '';

      const tlcSizeHdr = document.createElement('div');
      tlcSizeHdr.className = styles.optionLabelRow ?? '';
      const tlcSizeLabel = document.createElement('span');
      tlcSizeLabel.textContent = t('select.tlcSizeLabel');
      const tlcSizeNote = document.createElement('span');
      tlcSizeNote.className = styles.optionSubNote ?? '';
      tlcSizeHdr.append(tlcSizeLabel, tlcSizeNote);

      const tlcSizeSelect = document.createElement('select');
      tlcSizeSelect.className = styles.tlcSizeSelect ?? '';
      tlcSizeSelect.dataset.testid = 'tlc-size-select';
      for (let n = 1; n <= TLC_TEAM_SIZE; n += 1) {
        const opt = document.createElement('option');
        opt.value = String(n);
        opt.textContent = t('select.teamSizeValue', { n });
        tlcSizeSelect.appendChild(opt);
      }

      const syncTlcSizeUi = (n: number) => {
        tlcSizeSelect.value = String(n);
        tlcSizeNote.textContent = t('select.teamSizeValue', { n });
        tlcInfo.textContent = t('select.tlcDesc', { n });
      };
      syncTlcSizeUi(currentConfig.tlcTeamSize ?? TLC_TEAM_SIZE);

      const onTlcSizeChange = () => {
        opts.uiAudio.playClick();
        const raw = Number(tlcSizeSelect.value);
        const n = Number.isFinite(raw) ? Math.max(1, Math.min(TLC_TEAM_SIZE, Math.round(raw))) : TLC_TEAM_SIZE;
        updateCfg({ tlcTeamSize: n });
        syncTlcSizeUi(n);
      };
      const onTlcSizeKey = (e: KeyboardEvent) => e.stopPropagation();
      tlcSizeSelect.addEventListener('change', onTlcSizeChange);
      tlcSizeSelect.addEventListener('keydown', onTlcSizeKey);
      cleanups.push(() => {
        tlcSizeSelect.removeEventListener('change', onTlcSizeChange);
        tlcSizeSelect.removeEventListener('keydown', onTlcSizeKey);
      });

      const syncTlcTeamUi = (team: 0 | 1) => {
        tlcBlueBtn.className = `${styles.segBtn ?? ''} ${team === 0 ? (styles.segBtnActive ?? '') : ''}`;
        tlcRedBtn.className = `${styles.segBtn ?? ''} ${team === 1 ? (styles.segBtnActive ?? '') : ''}`;
      };
      syncTlcTeamUi(currentConfig.playerTeam);
      const onPickTlcTeam = (team: 0 | 1) => {
        opts.uiAudio.playClick();
        const variant: CharacterVariant = team === 0 ? 'azure' : 'crimson';
        updateCfg({ playerTeam: team, playerVariant: variant });
        opts.onVariantChange?.(variant);
        syncTlcTeamUi(team);
      };
      const onTlcBlue = () => onPickTlcTeam(0);
      const onTlcRed = () => onPickTlcTeam(1);
      tlcBlueBtn.addEventListener('click', onTlcBlue);
      tlcRedBtn.addEventListener('click', onTlcRed);
      cleanups.push(
        bindUiHoverAudio(tlcBlueBtn, opts.uiAudio),
        bindUiHoverAudio(tlcRedBtn, opts.uiAudio),
        () => {
          tlcBlueBtn.removeEventListener('click', onTlcBlue);
          tlcRedBtn.removeEventListener('click', onTlcRed);
        }
      );
      const subSkillPicker = createTamLoSubSkillPicker({
        initial: normalizeTamLoSubSkills(currentConfig.playerSubSkills, currentConfig.playerCharacter),
        onChange: (next) => {
          opts.uiAudio.playClick();
          updateCfg({ playerSubSkills: next });
        },
        compact: true,
      });
      tlcTeamRow.append(tlcBlueBtn, tlcRedBtn);
      tlcGroup.append(tlcTeamHdr, tlcTeamRow, tlcSizeHdr, tlcSizeSelect, subSkillPicker.element, tlcInfo);

      const syncModeUi = (mode: MatchMode) => {
        soloBtn.className = `${styles.modeBtn ?? ''} ${mode === 'solo' ? (styles.modeBtnActive ?? '') : ''}`;
        teamBtn.className = `${styles.modeBtn ?? ''} ${mode === 'team' ? (styles.modeBtnActive ?? '') : ''}`;
        tlcBtn.className = `${styles.modeBtn ?? ''} ${mode === 'theLucChien' ? (styles.modeBtnActive ?? '') : ''}`;
        tamLoBtn.className = `${styles.modeBtn ?? ''} ${mode === 'tamLo' ? (styles.modeBtnActive ?? '') : ''}`;
        const isTeam = mode === 'team';
        if (root) root.dataset.mode = mode;
        charInfo.paint(currentConfig.playerCharacter ?? DEFAULT_CHARACTER_ID, getBalanceSetting(), mode === 'tamLo' ? 'tamLo' : undefined);
        const isTlc = mode === 'theLucChien';
        const isTamLo = mode === 'tamLo';
        if (teamLobby) {
          teamLobby.root.style.display = isTeam ? 'flex' : 'none';
        }
        stageBar.style.display = isTeam ? 'none' : 'flex';
        centerStage.style.justifyContent = isTeam ? 'center' : 'flex-end';
        centerStage.style.cursor = isTeam ? 'default' : 'grab';
        roundsGroup.style.display = isTlc || isTamLo ? 'none' : 'flex';
        oppCharGroup.style.display = isTeam || isTlc || isTamLo ? 'none' : 'flex';
        const watching = currentConfig.spectate === true;
        oppGroup.style.display = isTeam || isTlc || isTamLo || watching ? 'none' : 'flex';
        tlcGroup.style.display = isTlc || isTamLo ? 'flex' : 'none';
        tlcTeamHdr.style.display = watching ? 'none' : '';
        tlcTeamRow.style.display = watching ? 'none' : '';
        tlcSizeHdr.style.display = isTlc ? 'flex' : 'none';
        tlcSizeSelect.style.display = isTlc ? 'block' : 'none';
        subSkillPicker.element.style.display = isTamLo && !watching ? 'flex' : 'none';
        if (isTlc) {
          syncTlcTeamUi(currentConfig.playerTeam);
          syncTlcSizeUi(currentConfig.tlcTeamSize ?? TLC_TEAM_SIZE);
        } else if (isTamLo) {
          syncTlcTeamUi(currentConfig.playerTeam);
          if (!currentConfig.playerSubSkills) {
            const defSub = defaultTamLoSubSkills(currentConfig.playerCharacter);
            updateCfg({ playerSubSkills: defSub });
            subSkillPicker.setSelected(defSub);
          }
          tlcInfo.textContent = t(watching ? 'spectate.tamLoDesc' : 'select.tamLoDesc');
        }
        syncOpponentUi(currentConfig.opponentKind);
        syncRoleUi();
      };

      const onSoloMode = () => {
        opts.uiAudio.playClick();
        if (currentConfig.mode !== 'solo') {
          updateCfg({ mode: 'solo' });
          syncModeUi('solo');
        }
      };
      const onTeamMode = () => {
        opts.uiAudio.playClick();
        if (currentConfig.mode !== 'team') {
          updateCfg({ mode: 'team' });
          syncModeUi('team');
        }
      };
      const onTlcMode = () => {
        opts.uiAudio.playClick();
        if (currentConfig.mode !== 'theLucChien') {
          const variant: CharacterVariant = currentConfig.playerTeam === 0 ? 'azure' : 'crimson';
          updateCfg({ mode: 'theLucChien', playerVariant: variant });
          opts.onVariantChange?.(variant);
          syncModeUi('theLucChien');
        }
      };
      const onTamLoMode = () => {
        opts.uiAudio.playClick();
        if (currentConfig.mode !== 'tamLo') {
          const variant: CharacterVariant = currentConfig.playerTeam === 0 ? 'azure' : 'crimson';
          updateCfg({ mode: 'tamLo', playerVariant: variant });
          opts.onVariantChange?.(variant);
          syncModeUi('tamLo');
        }
      };
      const onModeTab = () => showTab('options');
      modeWrap.addEventListener('click', onModeTab);
      cleanups.push(() => modeWrap.removeEventListener('click', onModeTab));
      soloBtn.addEventListener('click', onSoloMode);
      teamBtn.addEventListener('click', onTeamMode);
      tlcBtn.addEventListener('click', onTlcMode);
      tamLoBtn.addEventListener('click', onTamLoMode);
      cleanups.push(
        bindUiHoverAudio(soloBtn, opts.uiAudio),
        bindUiHoverAudio(teamBtn, opts.uiAudio),
        bindUiHoverAudio(tlcBtn, opts.uiAudio),
        bindUiHoverAudio(tamLoBtn, opts.uiAudio),
        () => {
          soloBtn.removeEventListener('click', onSoloMode);
          teamBtn.removeEventListener('click', onTeamMode);
          tlcBtn.removeEventListener('click', onTlcMode);
          tamLoBtn.removeEventListener('click', onTamLoMode);
        }
      );

      syncModeUi(currentConfig.mode);

      const onOppAi = () => {
        opts.uiAudio.playClick();
        if (currentConfig.opponentKind !== 'ai') {
          updateCfg({ opponentKind: 'ai' });
          syncOpponentUi('ai');
        }
      };
      const onOppDummy = () => {
        opts.uiAudio.playClick();
        if (currentConfig.opponentKind !== 'dummy') {
          updateCfg({ opponentKind: 'dummy' });
          syncOpponentUi('dummy');
        }
      };
      oppAiBtn.addEventListener('click', onOppAi);
      oppDummyBtn.addEventListener('click', onOppDummy);
      cleanups.push(
        bindUiHoverAudio(oppAiBtn, opts.uiAudio),
        bindUiHoverAudio(oppDummyBtn, opts.uiAudio),
        () => {
          oppAiBtn.removeEventListener('click', onOppAi);
          oppDummyBtn.removeEventListener('click', onOppDummy);
        }
      );

      rightPanel.append(
        tabRow,
        charInfo.element,
        optionsPane
      );
      optionsPane.append(roleGroup, tlcGroup, roundsGroup, oppGroup, oppCharGroup, diffGroup, potRow);
      paintCharInfo = (id: string): void => {
        charInfo.paint(id, getBalanceSetting(), currentConfig.mode === 'tamLo' ? 'tamLo' : undefined);
        showTab('info');
      };
      showTab('info');

      // Footer Left: Back
      const footerLeft = document.createElement('div');
      footerLeft.className = `${styles.selectFooterLeft ?? ''} ${styles.overlayInteractive ?? ''}`;
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = styles.btnSecondary ?? '';
      backBtn.dataset.testid = 'btn-back';
      backBtn.textContent = t('select.back');
      const onBackClick = () => {
        opts.uiAudio.playClick();
        opts.onBack();
      };
      backBtn.addEventListener('click', onBackClick);
      cleanups.push(
        bindUiHoverAudio(backBtn, opts.uiAudio),
        () => backBtn.removeEventListener('click', onBackClick)
      );
      footerLeft.appendChild(backBtn);

      // Footer Right: Enter Match
      const footerRight = document.createElement('div');
      footerRight.className = `${styles.selectFooterRight ?? ''} ${styles.overlayInteractive ?? ''}`;
      enterBtn.type = 'button';
      enterBtn.className = `${styles.btnPrimary ?? ''} ${styles.enterMatchBtn ?? ''}`;
      enterBtn.dataset.testid = 'btn-enter-match';
      const onEnterClick = () => {
        opts.uiAudio.playClick();
        opts.onEnterMatch(currentConfig);
      };
      enterBtn.addEventListener('click', onEnterClick);
      cleanups.push(
        bindUiHoverAudio(enterBtn, opts.uiAudio),
        () => enterBtn.removeEventListener('click', onEnterClick)
      );
      footerRight.appendChild(enterBtn);

      root.append(header, leftPanel, centerStage, rightPanel, footerLeft, footerRight);
      container.appendChild(root);
      const lobbyRoot = teamLobby.root;
      cleanups.push(keepPanelsFitted(leftPanel, rightPanel, lobbyRoot));
      refit = () => {
        fitPanel(leftPanel);
        fitPanel(rightPanel);
        fitPanel(lobbyRoot);
      };
      refit();
    },
    setSkillPlaying(playing: boolean): void {
      if (!previewBtn) return;
      previewBtn.disabled = playing;
      previewBtn.textContent = t(playing ? 'select.previewPlaying' : 'select.previewSkill');
    },
    getStageElement(): HTMLElement | null {
      return stageEl;
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      previewBtn = null;
      stageEl = null;
      root?.remove();
      root = null;
    },
  };
}
