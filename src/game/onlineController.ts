import { t } from '../i18n';
import {
  LOBBY_RECONNECT_GRACE_MS,
  createLobbyClient,
  sanitizeNickname,
  type LobbyClient,
  type NetDebugStats,
  type NetFaultConfig,
  type NetMatchClient,
  type NetStartInfo,
} from '../net';
import type { LobbyGameMode } from '../net/protocol';
import type { ArenaSceneHandle } from '../render';
import { renderCharacterFullBodyPortrait } from '../render/character/portrait';
import {
  createConfirmModal,
  createLoadingScreen,
  createOnlineLobbyScreen,
  createScoreboardScreen,
  type ConfirmModalHandle,
  type ScoreboardScreenHandle,
  createOnlineNickScreen,
  createOnlineRoomScreen,
  describeLobbyError,
  type LoadingScreenHandle,
  type OnlineLobbyScreenHandle,
  type OnlineRoomScreenHandle,
  type OnlineScreenHandle,
  type UiAudioController,
} from '../ui';
import styles from '../ui/styles/ui.module.css';
import { DEFAULT_MATCH_CONFIG } from './flow';
import {
  collectPreloadTargetFromRoom,
  createMatchPreloader,
  createMatchSession,
  type MatchSessionHandle,
} from './match';
import type { SettingsStore } from './settings';

const ENV_GAME_SERVER = (import.meta.env?.VITE_GAME_SERVER as string | undefined)?.trim();
export const ONLINE_DEFAULT_SERVER =
  ENV_GAME_SERVER && /^wss?:\/\//.test(ENV_GAME_SERVER) ? ENV_GAME_SERVER : 'ws://localhost:8787';
/** Render free tier sleeps when idle; keep retrying the first connection this long. */
export const SERVER_WAKE_RETRY_MS = 90_000;
const SERVER_WAKE_POLL_MS = 3000;

function isLocalServerUrl(url: string): boolean {
  return /^wss?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);
}
const NICK_KEY = 'hkgh.nick';
const SESSION_KEY = 'hkgh.online.session';
const RECONNECT_RETRY_MS = 1500;
const RECONNECT_RETRY_MAX_MS = 8000;

export type OnlineUiState = 'nick' | 'connecting' | 'lobby' | 'room' | 'match' | 'reconnecting';

interface SavedSession {
  readonly url: string;
  readonly token: string;
  readonly nick: string;
  readonly boot?: string;
}

function safeStorage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function resolveOnlineServerUrl(params: URLSearchParams): string {
  const raw = params.get('server');
  return raw && /^wss?:\/\//.test(raw) ? raw : ONLINE_DEFAULT_SERVER;
}

export function readSavedOnlineSession(serverUrl: string): SavedSession | null {
  const raw = safeStorage('session')?.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SavedSession>;
    if (v.url === serverUrl && typeof v.token === 'string' && typeof v.nick === 'string') {
      return { url: v.url, token: v.token, nick: v.nick, boot: typeof v.boot === 'string' ? v.boot : undefined };
    }
  } catch {
    // ignore corrupt entry
  }
  return null;
}

export interface OnlineControllerOptions {
  readonly sceneHandle: ArenaSceneHandle;
  readonly uiAudio: UiAudioController;
  readonly settingsStore: SettingsStore;
  readonly serverUrl: string;
  readonly fault?: NetFaultConfig;
  /** Back to the title screen. */
  readonly onExit: () => void;
  /** True while the 3D match is the visible thing (app switches music / audio pill). */
  readonly onMatchActive?: (active: boolean) => void;
}

export interface OnlineController {
  readonly state: OnlineUiState;
  readonly matchSession: MatchSessionHandle | null;
  readonly net: NetDebugStats | null;
  readonly confirmedHash: number | null;
  readonly debugInfo: {
    readonly state: OnlineUiState;
    readonly isHost: boolean;
    readonly roomId: string | null;
    readonly mySlot: number;
    readonly nick: string;
    readonly mode: LobbyGameMode | null;
    readonly roomSize: number | null;
  };
  /** Confirmed-world hash the client recorded at `tick` (debug / CDP checks). */
  hashAt(tick: number): number | null;
  stepFrame(rawDt: number, fps: number): void;
  dispose(): void;
}

/**
 * Drives the whole online UX on top of the shared 3D scene: nickname -> lobby -> room -> match -> back
 * to the same room, plus automatic reconnect (token kept in sessionStorage, 30 s grace on the server).
 */
export function createOnlineController(opts: OnlineControllerOptions): OnlineController {
  const { sceneHandle, uiAudio, settingsStore, serverUrl } = opts;
  const local = safeStorage('local');
  const session = safeStorage('session');

  let state: OnlineUiState = 'connecting';
  let nick = '';
  let lc: LobbyClient | null = null;
  let lastToken = '';
  let everHello = false;
  let inRoomBeforeDrop = false;
  /** Shown in the lobby after the match could not be loaded. */
  let loadFailed = false;
  let disposed = false;
  let reconnectDeadlineMs = 0;
  let reconnectAttempt = 0;
  let lastBoot = '';
  let stallBanner: HTMLDivElement | null = null;
  let wakeDeadlineMs = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  let nickScreen: OnlineScreenHandle | null = null;
  let lobbyScreen: OnlineLobbyScreenHandle | null = null;
  let roomScreen: OnlineRoomScreenHandle | null = null;
  let loadingScreen: LoadingScreenHandle | null = null;
  let overlay: HTMLDivElement | null = null;
  let leaveMatchBtn: HTMLButtonElement | null = null;
  let leaveConfirmModal: ConfirmModalHandle | null = null;
  let scoreboard: ScoreboardScreenHandle | null = null;

  let matchSession: MatchSessionHandle | null = null;
  let matchClient: NetMatchClient | null = null;
  let matchSeq = 0;
  let elapsedMatchSec = 0;
  const preloader = createMatchPreloader({ sceneHandle });

  const showMessage = (text: string | null): void => {
    if (text === null) {
      overlay?.remove();
      overlay = null;
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = styles.onlineMatchOverlay ?? '';
      overlay.dataset.testid = 'online-message';
      document.body.appendChild(overlay);
    }
    overlay.textContent = text;
  };

  const showStall = (on: boolean): void => {
    if (!on) {
      stallBanner?.remove();
      stallBanner = null;
      return;
    }
    if (stallBanner) return;
    const el = document.createElement('div');
    el.dataset.testid = 'online-stall-banner';
    el.textContent = t('online.stalled');
    el.setAttribute(
      'style',
      'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:60;padding:6px 14px;border-radius:8px;' +
        'background:rgba(20,14,10,0.85);color:#ffd36b;font:700 0.9rem sans-serif;pointer-events:none;'
    );
    document.body.appendChild(el);
    stallBanner = el;
  };

  const unmountMenus = (): void => {
    nickScreen?.unmount();
    nickScreen = null;
    lobbyScreen?.unmount();
    lobbyScreen = null;
    roomScreen?.unmount();
    roomScreen = null;
  };

  const disposeMatch = (dropClient: boolean = true): void => {
    matchSeq += 1;
    loadingScreen?.unmount();
    loadingScreen = null;
    leaveConfirmModal?.unmount();
    leaveConfirmModal = null;
    leaveMatchBtn?.remove();
    leaveMatchBtn = null;
    scoreboard?.unmount();
    scoreboard = null;
    if (matchSession) {
      matchSession.dispose();
      matchSession = null;
      opts.onMatchActive?.(false);
    }
    matchClient = null;
    if (dropClient) lc?.dropMatch();
    elapsedMatchSec = 0;
  };

  const saveSession = (token: string, name: string): void => {
    session?.setItem(SESSION_KEY, JSON.stringify({ url: serverUrl, token, nick: name, boot: lastBoot }));
  };

  const exit = (): void => {
    if (disposed) return;
    session?.removeItem(SESSION_KEY);
    opts.onExit();
  };

  // ------------------------------------------------------------ screens

  const showNick = (error?: string): void => {
    unmountMenus();
    showMessage(null);
    state = 'nick';
    const screen = createOnlineNickScreen({
      uiAudio,
      initialNick: nick || local?.getItem(NICK_KEY) || '',
      onSubmit: (name) => {
        const clean = sanitizeNickname(name);
        if (!clean) return;
        nick = clean;
        local?.setItem(NICK_KEY, clean);
        nickScreen?.unmount();
        nickScreen = null;
        showMessage(t('online.connecting'));
        state = 'connecting';
        connect(undefined);
      },
      onBack: exit,
    });
    nickScreen = screen;
    screen.mount(document.body);
    if (error) {
      const errEl = document.querySelector<HTMLElement>('[data-testid="online-nick-error"]');
      if (errEl) errEl.textContent = error;
    }
  };

  const showLobby = (message?: string): void => {
    unmountMenus();
    showMessage(null);
    state = 'lobby';
    const screen = createOnlineLobbyScreen({
      uiAudio,
      nick,
      serverUrl,
      onCreate: (name, pw, rounds, mode) =>
        lc?.createRoom(name, pw, mode === 'theLucChien' ? 18 : 5, rounds, mode),
      onJoin: (id, pw) => lc?.joinRoom(id, pw),
      onRefresh: () => lc?.list(),
      onBack: () => {
        lc?.dispose();
        lc = null;
        exit();
      },
    });
    lobbyScreen = screen;
    screen.mount(document.body);
    screen.setRooms(lc?.rooms ?? []);
    if (message) screen.setError(message);
    lc?.list();
  };

  const showRoom = (view: NonNullable<LobbyClient['room']>): void => {
    if (!roomScreen) {
      unmountMenus();
      showMessage(null);
      const screen = createOnlineRoomScreen({
        uiAudio,
        onSwitchTeam: (team) => lc?.switchTeam(team),
        onReady: (r) => lc?.setReady(r),
        onAddBot: (slot, diff) => lc?.addBot(slot, diff),
        onCharacter: (slot, id, subSkills) => lc?.setCharacter(slot, id, subSkills),
        onRemoveBot: (slot) => lc?.removeBot(slot),
        onKick: (slot) => lc?.kick(slot),
        onSetMode: (mode, tlcTeamSize, botDiff) => lc?.setRoomMode(mode, tlcTeamSize, botDiff),
        onSetBalance: (balance) => lc?.setRoomBalance(balance),
        onRenderPortrait: (characterId, variant) =>
          renderCharacterFullBodyPortrait(sceneHandle.renderer, characterId, variant),
        onStart: () => lc?.start(),
        onLeave: () => lc?.leaveRoom(),
      });
      roomScreen = screen;
      screen.mount(document.body);
    }
    state = 'room';
    roomScreen?.setRoom(view);
    roomScreen?.setError(null);
    if (view.stage === 'waiting') {
      preloader.schedule(collectPreloadTargetFromRoom(view));
    }
  };

  // ------------------------------------------------------------ match

  const beginMatch = (client: NetMatchClient): void => {
    preloader.pause();
    disposeMatch(false);
    unmountMenus();
    showMessage(null);
    state = 'match';
    matchClient = client;
    const seq = matchSeq;
    client.onMatchStart((info: NetStartInfo) => {
      if (disposed || seq !== matchSeq || matchSession) return;
      const sess = createMatchSession({
        sceneHandle,
        container: document.body,
        config: {
          ...DEFAULT_MATCH_CONFIG,
          mode: info.config.mode === 'loiDai' ? DEFAULT_MATCH_CONFIG.mode : info.config.mode,
        },
        countdownTicks: 0,
        isDebug: false,
        scriptMode: null,
        settingsStore,
        uiAudio,
        showControlsHint: true,
        onMatchComplete: (summary) => {
          if (disposed || seq !== matchSeq || scoreboard) return;
          scoreboard = createScoreboardScreen({
            summary,
            uiAudio,
            // Only this player returns to the room, and only when they click.
            onBack: () => lc?.backToRoom(),
          });
          scoreboard.mount(document.body);
        },
        online: {
          client,
          localFighterId: info.localFighterId,
          fighters: info.fighters,
          seed: info.seed,
          config: info.config,
        },
      });
      matchSession = sess;
      opts.onMatchActive?.(true);
      sess.startHud();
      loadingScreen = createLoadingScreen();
      loadingScreen.mount(document.body);
      loadingScreen.setProgress(8, 'loading.models');
      void sess
        .loadAndWarmup((pct, stageKey) => {
          if (seq === matchSeq) loadingScreen?.setProgress(pct, stageKey);
        })
        .then(() => {
          if (disposed || seq !== matchSeq) return;
          loadingScreen?.unmount();
          loadingScreen = null;
          // Load handshake: models + shaders are warm, the server may start the countdown.
          client.onGo(() => {
            if (seq === matchSeq) showMessage(null);
          });
          client.markLoaded();
          if (client.isWaitingForPeers()) {
            showMessage(t('online.waitPeers'));
          } else {
            showMessage(null);
          }
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `${styles.btnSecondary ?? ''} ${styles.onlineBtnSmall ?? ''} ${styles.onlineLeaveMatch ?? ''}`;
          btn.dataset.testid = 'btn-leave-match';
          btn.textContent = t('online.leaveMatch');
          btn.addEventListener('click', () => {
            uiAudio.playClick();
            if (leaveConfirmModal) return;
            leaveConfirmModal = createConfirmModal({
              message: t('online.confirmLeaveMatch'),
              testId: 'confirm-leave-match-modal',
              uiAudio,
              onConfirm: () => {
                leaveConfirmModal?.unmount();
                leaveConfirmModal = null;
                lc?.leaveRoom();
              },
              onCancel: () => {
                leaveConfirmModal?.unmount();
                leaveConfirmModal = null;
              },
            });
            leaveConfirmModal.mount(document.body);
          });
          document.body.appendChild(btn);
          leaveMatchBtn = btn;
        })
        .catch((err) => {
          console.error('Failed to load online match:', err);
          if (disposed || seq !== matchSeq) return;
          // Without this the player would sit on the loading screen for the whole match.
          loadFailed = true;
          lc?.leaveRoom();
        });
    });
  };

  // ------------------------------------------------------------ connection

  const handleRoom = (view: NonNullable<LobbyClient['room']>): void => {
    inRoomBeforeDrop = true;
    if (view.stage === 'waiting') {
      if (matchSession || state === 'match') disposeMatch();
      showRoom(view);
    } else {
      preloader.pause();
      unmountMenus();
      state = 'match';
      if (!matchSession) showMessage(t('online.matchLoading'));
    }
  };

  const scheduleReconnect = (): void => {
    if (disposed) return;
    const left = Math.max(0, Math.ceil((reconnectDeadlineMs - Date.now()) / 1000));
    if (Date.now() >= reconnectDeadlineMs) {
      session?.removeItem(SESSION_KEY);
      showMessage(null);
      lc = null;
      // A clean start: the next try waits for the server to wake up again and is not judged by the lost session.
      everHello = false;
      reconnectDeadlineMs = 0;
      reconnectAttempt = 0;
      lastToken = '';
      lastBoot = '';
      inRoomBeforeDrop = false;
      showNick(t('online.connectFailed'));
      return;
    }
    showMessage(t('online.reconnecting', { s: left }));
    reconnectAttempt += 1;
    const delay = Math.min(RECONNECT_RETRY_MAX_MS, RECONNECT_RETRY_MS * 1.4 ** (reconnectAttempt - 1));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!disposed) connect(lastToken || undefined);
    }, delay);
  };

  const handleDrop = (mine: LobbyClient): void => {
    if (disposed || mine !== lc) return;
    preloader.pause();
    lc = null;
    showStall(false);
    disposeMatch();
    unmountMenus();
    if (!everHello) {
      if (wakeDeadlineMs === 0) wakeDeadlineMs = Date.now() + SERVER_WAKE_RETRY_MS;
      if (!isLocalServerUrl(serverUrl) && Date.now() < wakeDeadlineMs) {
        showMessage(t('online.waking'));
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!disposed) connect(lastToken || undefined);
        }, SERVER_WAKE_POLL_MS);
        return;
      }
      wakeDeadlineMs = 0;
      // never got in: report instead of looping forever
      showMessage(null);
      showNick(t('online.connectFailed'));
      return;
    }
    state = 'reconnecting';
    if (reconnectDeadlineMs === 0) reconnectDeadlineMs = Date.now() + LOBBY_RECONNECT_GRACE_MS;
    scheduleReconnect();
  };

  function connect(token: string | undefined): void {
    lc?.dispose();
    const mine = createLobbyClient({ url: serverUrl, nickname: nick, token, fault: opts.fault });
    lc = mine;
    mine.setHandlers({
      onStall: (stalled) => {
        if (mine === lc) showStall(stalled);
      },
      onHello: ({ token: tk, nick: nm, resume, bootId }) => {
        if (mine !== lc) return;
        const resumed = lastToken !== '' && tk === lastToken;
        const wasInRoom = inRoomBeforeDrop;
        const restarted = bootId !== '' && lastBoot !== '' && bootId !== lastBoot;
        everHello = true;
        wakeDeadlineMs = 0;
        reconnectDeadlineMs = 0;
        reconnectAttempt = 0;
        lastToken = tk;
        lastBoot = bootId;
        nick = nm;
        showStall(false);
        saveSession(tk, nm);
        if (resume === 'none') {
          inRoomBeforeDrop = false;
          showLobby(
            !resumed && (wasInRoom || restarted)
              ? t(restarted ? 'online.serverRestarted' : 'online.sessionExpired')
              : undefined
          );
        } else if (resume === 'room') {
          inRoomBeforeDrop = true;
          showMessage(t('online.connecting'));
        } else {
          inRoomBeforeDrop = true;
          showMessage(t('online.matchLoading'));
        }
      },
      onRooms: (rooms) => lobbyScreen?.setRooms(rooms),
      onRoom: (view) => handleRoom(view),
      onLeft: (reason) => {
        preloader.pause();
        inRoomBeforeDrop = false;
        disposeMatch();
        const failed = loadFailed;
        loadFailed = false;
        showLobby(reason === 'kicked' ? t('online.kicked') : failed ? t('online.loadFailed') : undefined);
      },
      onError: (code, message) => {
        const text = describeLobbyError(code, message);
        if (roomScreen) roomScreen.setError(text);
        else if (lobbyScreen) lobbyScreen.setError(text);
        else if (state === 'connecting' || state === 'nick') showNick(text);
      },
      onMatch: (client) => beginMatch(client),
      onClose: () => handleDrop(mine),
    });
  }

  // ------------------------------------------------------------ start

  const saved = readSavedOnlineSession(serverUrl);
  if (saved) {
    nick = saved.nick;
    lastToken = saved.token;
    lastBoot = saved.boot ?? '';
    state = 'connecting';
    showMessage(t('online.connecting'));
    connect(saved.token);
  } else {
    showNick();
  }

  return {
    get state() {
      return state;
    },
    get matchSession() {
      return matchSession;
    },
    get net() {
      return matchClient ? matchClient.getDebugStats() : null;
    },
    get confirmedHash() {
      const cw = matchClient?.confirmedWorld;
      return cw ? (matchClient?.getConfirmedHash(cw.tick) ?? null) : null;
    },
    get debugInfo() {
      const room = lc?.room ?? null;
      return {
        state,
        isHost: room?.isHost ?? false,
        roomId: room?.id ?? null,
        mySlot: room?.mySlot ?? -1,
        nick,
        mode: room ? (room.mode ?? 'loiDai') : null,
        roomSize: room?.size ?? null,
      };
    },
    hashAt(tick: number): number | null {
      return matchClient?.getConfirmedHash(tick) ?? null;
    },
    stepFrame(rawDt: number, fps: number): void {
      const s = matchSession;
      if (!s) return;
      if (s.ready && !s.isPaused()) elapsedMatchSec += Math.min(rawDt, 0.1);
      s.stepFrame(rawDt, fps, elapsedMatchSec);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      preloader.dispose();
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      disposeMatch();
      unmountMenus();
      showMessage(null);
      showStall(false);
      lc?.dispose();
      lc = null;
    },
  };
}
