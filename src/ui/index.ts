import './styles/tokens.css';
import { t } from '../i18n';

export {
  createAudioCornerPill,
  type AudioCornerPillHandle,
  type AudioCornerPillOptions,
  type UiScreenHandle,
} from './AudioCornerPill';
export {
  attachGlobalContextMenuGuard,
  type GlobalContextMenuGuardHandle,
} from './contextMenuGuard';
export { createSpectatorBar, type SpectatorBarHandle } from './SpectatorBar';
export { createTouchControls, type TouchControlsHandle, type TouchControlsOptions } from './TouchControls';
export { createCountdownOverlay, type CountdownOverlayHandle } from './CountdownOverlay';
export { createLoadingScreen, type LoadingScreenHandle } from './LoadingScreen';
export { createMatchHud, type MatchHudHandle, type MatchHudOptions } from './MatchHud';
export {
  TAM_LO_MINIMAP_SIZE_PX,
  createTamLoMinimap,
  minimapPxToWorld,
  worldToMinimapPx,
  type TamLoMinimapHandle,
  type TamLoMinimapOptions,
} from './TamLoMinimap';
export { createConfirmModal, type ConfirmModalHandle, type ConfirmModalOptions } from './ConfirmModal';
export { createPauseMenu, type PauseMenuHandle, type PauseMenuOptions } from './PauseMenu';
export {
  TLC_LEADERBOARD_COL_KEYS,
  buildScoreboardTable,
  compareTlcLeaderboardStats,
  createScoreboardScreen,
  sortParticipants,
  sortTlcParticipants,
  type ScoreboardScreenHandle,
  type ScoreboardScreenOptions,
} from './ScoreboardScreen';
export {
  createRoundSummaryScreen,
  type RoundSummaryScreenHandle,
  type RoundSummaryScreenOptions,
} from './RoundSummaryScreen';
export { createResultScreen, type ResultScreenHandle, type ResultScreenOptions } from './ResultScreen';
export { createSelectScreen, type SelectScreenHandle, type SelectScreenOptions } from './SelectScreen';
export { createCharacterInfoPanel, type CharacterInfoPanelHandle } from './characterInfoPanel';
export {
  createTeamLobbyPanel,
  type TeamLobbyPanelHandle,
  type TeamLobbyPanelOptions,
} from './TeamLobbyPanel';
export {
  createOnlineLobbyScreen,
  createOnlineNickScreen,
  createOnlineRoomScreen,
  describeLobbyError,
  type OnlineLobbyScreenHandle,
  type OnlineRoomScreenHandle,
  type OnlineScreenHandle,
} from './OnlineScreens';
export { createSettingsModal, type SettingsModalHandle, type SettingsModalOptions } from './SettingsModal';
export { createTitleScreen, type TitleScreenHandle, type TitleScreenOptions } from './TitleScreen';
export { bindUiHoverAudio, createUiAudioController, type UiAudioController } from './uiAudio';

export interface DebugOverlayHandle {
  setFps(fps: number): void;
  dispose(): void;
}

export function createDebugOverlay(container: HTMLElement): DebugOverlayHandle {
  const el = document.createElement('div');
  el.dataset.testid = 'debug-overlay';
  Object.assign(el.style, {
    position: 'fixed',
    top: '8px',
    left: '8px',
    padding: '4px 8px',
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    color: '#f8fafc',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '12px',
    lineHeight: '1.4',
    borderRadius: '4px',
    pointerEvents: 'none',
    zIndex: '1000',
  });
  el.textContent = t('debug.fps', { fps: 0 });
  container.appendChild(el);

  return {
    setFps(fps: number): void {
      el.textContent = t('debug.fps', { fps });
    },
    dispose(): void {
      el.remove();
    },
  };
}
