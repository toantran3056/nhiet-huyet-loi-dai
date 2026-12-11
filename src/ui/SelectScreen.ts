import type {
  AiDifficulty,
  MatchConfig,
  MatchMode,
  MatchRoundOption,
  OpponentKind,
  TeamSizeOption,
} from '../game/flow';
import { getOpponentVariant } from '../game/flow';
import { t, tBalance } from '../i18n';
import { getBalanceSetting } from '../game/balanceSettings';
import { DEFAULT_CHARACTER_ID, getCharacter, isCharacterSelectable } from '../sim/characters';
import { TLC_TEAM_SIZE } from '../sim/config';
import { createBotCharSelect, createCharacterPicker } from './CharacterPicker';
import type { CharacterVariant } from '../render/character';
import styles from './styles/ui.module.css';
import {
  attachCloudCorners,
  createLockSvg,
  createPhongLoiSkillSvg,
  createSkillIcon,
  createSpearMiniSvg,
} from './svgIcons';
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
 * - Left: playable Thiết Thương + 3 locked "Sắp ra mắt" slots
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

      modeWrap.append(soloBtn, teamBtn, tlcBtn);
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

      const charHead = document.createElement('div');
      charHead.className = styles.charHeaderRow ?? '';
      const charName = document.createElement('h2');
      charName.className = styles.charNameBig ?? '';
      charName.textContent = t('char.thuong.name');
      const weaponPill = document.createElement('span');
      weaponPill.className = styles.charWeaponPill ?? '';
      weaponPill.textContent = `${t('select.weaponLabel')}: ${t('char.thuong.weapon')}`;
      charHead.append(charName, weaponPill);

      const charDesc = document.createElement('p');
      charDesc.className = styles.charDesc ?? '';
      charDesc.textContent = t('char.thuong.desc');

      const skillBox = document.createElement('div');
      skillBox.className = styles.skillBox ?? '';
      const skillHead = document.createElement('div');
      skillHead.className = styles.skillHeader ?? '';
      const skIcon = document.createElement('div');
      skIcon.className = styles.skillIconSmall ?? '';
      skIcon.appendChild(createPhongLoiSkillSvg());
      const skMeta = document.createElement('div');
      const skTitle = document.createElement('div');
      skTitle.className = styles.skillTitle ?? '';
      skTitle.textContent = `${t('select.skillLabel')}: ${t('char.thuong.skillName')}`;
      const skStats = document.createElement('div');
      skStats.className = styles.skillStats ?? '';
      skStats.textContent = t('select.skillStats');
      skMeta.append(skTitle, skStats);
      skillHead.append(skIcon, skMeta);

      const skDesc = document.createElement('div');
      skDesc.className = styles.charDesc ?? '';
      skDesc.textContent = t('char.thuong.skillDesc');

      const kepGuide = document.createElement('div');
      kepGuide.className = styles.kepCallout ?? '';
      kepGuide.innerHTML = '';
      const kepBold = document.createElement('strong');
      kepBold.textContent = `${t('select.kepGuideTitle')}: `;
      const kepSpan = document.createElement('span');
      kepSpan.textContent = t('select.kepGuideBody');
      kepGuide.append(kepBold, kepSpan);

      const procGuide = document.createElement('div');
      procGuide.className = styles.kepCallout ?? '';
      const procBold = document.createElement('strong');
      procBold.textContent = `${t('select.procGuideTitle')}: `;
      const procSpan = document.createElement('span');
      procSpan.textContent = t('select.procGuideBody');
      procGuide.append(procBold, procSpan);

      skillBox.append(skillHead, skDesc, kepGuide, procGuide);

      // 9n: per-character panel (F1-F3 + passives) for the non-spear characters; spear keeps the original text.
      paintCharInfo = (id: string): void => {
        const bal = getBalanceSetting();
        const spear = id === DEFAULT_CHARACTER_ID;
        kepGuide.style.display = spear && bal !== 'v2' ? '' : 'none';
        procGuide.style.display = spear && bal !== 'v2' ? '' : 'none';
        skStats.style.display = spear ? '' : 'none';
        skIcon.replaceChildren();
        if (spear) {
          charName.textContent = t('char.thuong.name');
          weaponPill.textContent = `${t('select.weaponLabel')}: ${t('char.thuong.weapon')}`;
          skTitle.textContent = `${t('select.skillLabel')}: ${t('char.thuong.skillName')}`;
          skIcon.appendChild(createPhongLoiSkillSvg());
          if (bal === 'v2') {
            // 16r: v2 text (charinfo.v2.thietThuong.*) replaces the long v1 guide text.
            charDesc.textContent = t('charinfo.v2.thietThuong.desc');
            skDesc.replaceChildren();
            for (const key of ['f1', 'pass']) {
              const line = document.createElement('div');
              line.textContent = t(`charinfo.v2.thietThuong.${key}`);
              line.style.marginBottom = '4px';
              skDesc.appendChild(line);
            }
            return;
          }
          charDesc.textContent = t('char.thuong.desc');
          skDesc.textContent = t('char.thuong.skillDesc');
          return;
        }
        const def = getCharacter(id, bal);
        charName.textContent = t(def.nameKey);
        weaponPill.textContent = `${t('select.weaponLabel')}: ${t(`charinfo.${id}.weapon`)}`;
        charDesc.textContent = tBalance(`charinfo.${id}.desc`, bal);
        skTitle.textContent = `${t('select.skillLabel')}: ${def.skills.filter(Boolean).map((sk) => t(`skill.${sk}`)).join(' · ')}`;
        const firstSkill = def.skills.find(Boolean);
        const icon = firstSkill ? createSkillIcon(firstSkill) : null;
        if (icon) skIcon.appendChild(icon);
        skDesc.replaceChildren();
        for (const key of ['f1', 'f2', 'f3', 'pass']) {
          const text = tBalance(`charinfo.${id}.${key}`, bal);
          if (text === `charinfo.${id}.${key}`) continue; // line not defined for this character
          const line = document.createElement('div');
          line.textContent = text;
          line.style.marginBottom = '4px';
          skDesc.appendChild(line);
        }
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

      // Match options title
      const optionsTitle = document.createElement('h3');
      optionsTitle.className = styles.sectionTitle ?? '';
      optionsTitle.style.marginTop = '0.2rem';
      optionsTitle.textContent = t('select.matchOptions');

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

      const syncOpponentUi = (kind: OpponentKind) => {
        oppAiBtn.className = `${styles.segBtn ?? ''} ${kind === 'ai' ? (styles.segBtnActive ?? '') : ''}`;
        oppDummyBtn.className = `${styles.segBtn ?? ''} ${kind === 'dummy' ? (styles.segBtnActive ?? '') : ''}`;
        if (currentConfig.mode === 'solo') {
          diffGroup.style.display = kind === 'ai' ? 'flex' : 'none';
          potRow.style.display = kind === 'dummy' ? 'flex' : 'none';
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
      tlcTeamRow.append(tlcBlueBtn, tlcRedBtn);
      tlcGroup.append(tlcTeamHdr, tlcTeamRow, tlcSizeHdr, tlcSizeSelect, tlcInfo);

      const syncModeUi = (mode: MatchMode) => {
        soloBtn.className = `${styles.modeBtn ?? ''} ${mode === 'solo' ? (styles.modeBtnActive ?? '') : ''}`;
        teamBtn.className = `${styles.modeBtn ?? ''} ${mode === 'team' ? (styles.modeBtnActive ?? '') : ''}`;
        tlcBtn.className = `${styles.modeBtn ?? ''} ${mode === 'theLucChien' ? (styles.modeBtnActive ?? '') : ''}`;
        const isTeam = mode === 'team';
        const isTlc = mode === 'theLucChien';
        if (teamLobby) {
          teamLobby.root.style.display = isTeam ? 'flex' : 'none';
        }
        stageBar.style.display = isTeam ? 'none' : 'flex';
        centerStage.style.justifyContent = isTeam ? 'center' : 'flex-end';
        centerStage.style.cursor = isTeam ? 'default' : 'grab';
        roundsGroup.style.display = isTlc ? 'none' : 'flex';
        oppCharGroup.style.display = isTeam || isTlc ? 'none' : 'flex';
        oppGroup.style.display = isTeam || isTlc ? 'none' : 'flex';
        tlcGroup.style.display = isTlc ? 'flex' : 'none';
        if (isTlc) {
          syncTlcTeamUi(currentConfig.playerTeam);
          syncTlcSizeUi(currentConfig.tlcTeamSize ?? TLC_TEAM_SIZE);
        }
        syncOpponentUi(currentConfig.opponentKind);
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
      soloBtn.addEventListener('click', onSoloMode);
      teamBtn.addEventListener('click', onTeamMode);
      tlcBtn.addEventListener('click', onTlcMode);
      cleanups.push(
        bindUiHoverAudio(soloBtn, opts.uiAudio),
        bindUiHoverAudio(teamBtn, opts.uiAudio),
        bindUiHoverAudio(tlcBtn, opts.uiAudio),
        () => {
          soloBtn.removeEventListener('click', onSoloMode);
          teamBtn.removeEventListener('click', onTeamMode);
          tlcBtn.removeEventListener('click', onTlcMode);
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
        charHead,
        charDesc,
        skillBox,
        optionsTitle,
        tlcGroup,
        roundsGroup,
        oppGroup,
        oppCharGroup,
        diffGroup,
        potRow
      );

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
      const enterBtn = document.createElement('button');
      enterBtn.type = 'button';
      enterBtn.className = `${styles.btnPrimary ?? ''} ${styles.enterMatchBtn ?? ''}`;
      enterBtn.dataset.testid = 'btn-enter-match';
      enterBtn.textContent = t('select.enterMatch');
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
