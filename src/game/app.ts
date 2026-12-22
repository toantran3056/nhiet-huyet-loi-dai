import * as THREE from 'three';
import { getSharedAudioEngine } from '../audio';
import { parseNetFaultParams, type NetDebugStats } from '../net';
import {
  createArenaScene,
  createCharacterModel,
  createVfxSystem,
  type CharacterAnimController,
  type CharacterModelHandle,
  type CharacterVariant,
  type VfxSystemHandle,
} from '../render';
import {
  WEAPON_BLADE_BASE_LOCAL_Y,
  createCharacterAnimController,
} from '../render/character';
import {
  createAudioCornerPill,
  createLoadingScreen,
  createPauseMenu,
  createResultScreen,
  createSelectScreen,
  createSettingsModal,
  createTitleScreen,
  createUiAudioController,
  type LoadingScreenHandle,
  type PauseMenuHandle,
  type ResultScreenHandle,
  type SelectScreenHandle,
  type SettingsModalHandle,
  type TitleScreenHandle,
} from '../ui';
import {
  ARENA_CAMERA_COLLIDERS,
  CAMERA_LIMITS,
  createOrbitCamera,
  type OrbitCameraHandle,
} from './camera';
import {
  DEFAULT_MATCH_CONFIG,
  createFlowMachine,
  generateOfflineMatchSeed,
  parseAiDifficultyParam,
  type AiDifficulty,
  type MatchConfig,
  type OpponentKind,
  type ScreenState,
} from './flow';
import {
  createMatchPreloader,
  createMatchSession,
  type GameDebugState,
  type MatchPreloaderHandle,
  type MatchSessionHandle,
} from './match';
import {
  createOnlineController,
  readSavedOnlineSession,
  resolveOnlineServerUrl,
  type OnlineController,
} from './onlineController';
import { t } from '../i18n';
import { isQualitySetting } from '../render/adaptiveQuality';
import { lockBrowserZoom } from '../ui/browserZoomLock';
import { isTouchFirstDevice } from '../ui/TouchControls';
import { wasRecoveredFromCrash } from '../render/deviceTier';
import { createSettingsStore } from './settings';

const SELECT_MODEL_YAW = -0.18;
const SELECT_CAMERA_YAW = 0.25;
const SELECT_CAMERA_PITCH_DEG = 12;
const SELECT_CAMERA_DISTANCE = 5.15;
const SELECT_CAMERA_TARGET_Y = 0.96;
const PREVIEW_HEAVY_WHOOSH_TICKS: readonly number[] = [27.5, 34.2, 40.2, 45.8, 51.8, 61.5];
const PREVIEW_DASH_START_TICKS: readonly number[] = [24.5, 33.0, 39.0, 43.5, 49.4];

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseNumberParam(params: URLSearchParams, key: string, fallback: number): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Mounts the complete Phase 6 game application:
 * Title (3D snowy courtyard orbit) -> Character Select (3D drag-rotate + skill preview) ->
 * Loading & Shader Warmup -> Match (Countdown + Wuxia HUD + Pause) -> Result -> Rematch / Select.
 */
export function mountGameApp(searchParams: URLSearchParams): () => void {
  const isQuick = searchParams.get('quick') === '1';
  const dummyParam = searchParams.get('dummy');
  const opponentPotions = dummyParam === 'pot';
  const aiParam = parseAiDifficultyParam(searchParams);
  const opponentKind: OpponentKind =
    aiParam !== null ? 'ai' : dummyParam !== null ? 'dummy' : DEFAULT_MATCH_CONFIG.opponentKind;
  const aiDifficulty: AiDifficulty = aiParam ?? DEFAULT_MATCH_CONFIG.aiDifficulty;
  const hasExplicitSeed = searchParams.has('seed');
  const seed = hasExplicitSeed
    ? Math.round(parseNumberParam(searchParams, 'seed', DEFAULT_MATCH_CONFIG.seed))
    : generateOfflineMatchSeed();

  const settingsStore = createSettingsStore();
  const qParam = searchParams.get('quality');
  if (isQualitySetting(qParam)) {
    settingsStore.update({ quality: qParam });
  }
  const audioEngine = getSharedAudioEngine();
  const uiAudio = createUiAudioController(audioEngine, settingsStore);

  if (isTouchFirstDevice()) lockBrowserZoom();
  let noticeEl: HTMLElement | null = null;
  const showNotice = (testId: string, text: string, ms: number): void => {
    noticeEl?.remove();
    const note = document.createElement('div');
    noticeEl = note;
    note.dataset.testid = testId;
    note.textContent = text;
    note.style.cssText =
      'position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:90;max-width:88vw;padding:.6rem 1rem;' +
      'border-radius:.5rem;background:rgba(22,16,13,.92);color:#f8da7c;font-family:var(--font-body);font-size:.85rem;text-align:center;pointer-events:none';
    document.body.appendChild(note);
    window.setTimeout(() => note.remove(), ms);
  };
  const sceneHandle = createArenaScene(document.body, {
    quality: settingsStore.get().quality,
    onGraphicsLost: (lost) => {
      const back = settingsStore.get().quality === 'auto' ? 'app.gfxBackLighter' : 'app.gfxBackFixed';
      showNotice('gfx-notice', t(lost ? 'app.gfxLost' : back), 8000);
    },
  });

  const flow = createFlowMachine('title', {
    opponentKind,
    aiDifficulty,
    opponentPotions,
    seed,
  });

  const audioPill = createAudioCornerPill({ audio: audioEngine, uiAudio });
  audioPill.mount(document.body);

  let titleScreen: TitleScreenHandle | null = null;
  let selectScreen: SelectScreenHandle | null = null;
  let loadingScreen: LoadingScreenHandle | null = null;
  let pauseMenu: PauseMenuHandle | null = null;
  let resultScreen: ResultScreenHandle | null = null;
  let settingsModal: SettingsModalHandle | null = null;
  let selectPreloader: MatchPreloaderHandle | null = null;
  let matchSession: MatchSessionHandle | null = null;
  let onlineCtl: OnlineController | null = null;
  const onlineServerUrl = resolveOnlineServerUrl(searchParams);
  const onlineFault = parseNetFaultParams(searchParams);

  // Title orbit camera state
  let titleYaw = 0.25;
  const titleFocus = new THREE.Vector3(0, 1.8, 0);

  // Select preview state
  let selectCamera: OrbitCameraHandle | null = null;
  let previewModel: CharacterModelHandle | null = null;
  let previewCtrl: CharacterAnimController | null = null;
  let previewVfx: VfxSystemHandle | null = null;
  let previewReady = false;
  let previewLoadSeq = 0;
  let previewYaw = SELECT_MODEL_YAW;
  let previewSkillPlaying = false;
  let previewSlamTriggered = false;
  let previewJumpTriggered = false;
  let previewLandSlamTriggered = false;
  let previewLandHopTriggered = false;
  let previewHeavyWhooshIdx = 0;
  let previewDashIdx = 0;
  let previewHasPrevTip = false;
  const previewPrevTip = new THREE.Vector3();
  const previewTipWorld = new THREE.Vector3();
  const previewBaseWorld = new THREE.Vector3();
  const previewHipsWorld = new THREE.Vector3();
  const previewBaseLocal = new THREE.Vector3(0, WEAPON_BLADE_BASE_LOCAL_Y, 0);
  const previewFocus = new THREE.Vector3(0, SELECT_CAMERA_TARGET_Y, 0);

  let loadSeq = 0;
  let disposed = false;
  let firstMatchHasRun = false;
  let firstMatchElapsedSec = 0;

  let currentFps = 0;
  let frameCount = 0;
  let fpsWindowStart = performance.now();
  let matchFirstSecondFps: number | null = null;
  let matchFirstSecMaxFrameMs = 0;
  let matchFirstSecFrameIdx = 0;
  const matchFirstSecSpikes: Array<{ idx: number; dtMs: number; stepMs: number }> = [];
  const matchFpsSamples: number[] = [];
  let matchStartMs = 0;
  let matchSecondBucket = 0;
  let matchFpsClockArmed = false;

  const disposeSelectPreview = (): void => {
    previewLoadSeq += 1;
    selectPreloader?.dispose();
    selectPreloader = null;
    previewReady = false;
    previewSkillPlaying = false;
    previewSlamTriggered = false;
    previewJumpTriggered = false;
    previewLandSlamTriggered = false;
    previewLandHopTriggered = false;
    previewHeavyWhooshIdx = 0;
    previewDashIdx = 0;
    previewHasPrevTip = false;
    selectCamera?.dispose();
    selectCamera = null;
    previewVfx?.dispose();
    previewVfx = null;
    previewCtrl?.dispose();
    previewCtrl = null;
    if (previewModel) {
      previewModel.group.removeFromParent();
      previewModel.rig.skeleton.dispose();
      previewModel.dispose();
      previewModel = null;
    }
    sceneHandle.renderer.renderLists.dispose();
  };

  const disposeMatchSession = (): void => {
    if (matchSession) {
      matchSession.dispose();
      matchSession = null;
    }
  };

  const unmountAllOverlays = (): void => {
    titleScreen?.unmount();
    titleScreen = null;
    selectScreen?.unmount();
    selectScreen = null;
    loadingScreen?.unmount();
    loadingScreen = null;
    pauseMenu?.unmount();
    pauseMenu = null;
    resultScreen?.unmount();
    resultScreen = null;
  };

  const openSettings = (): void => {
    if (settingsModal) return;
    settingsModal = createSettingsModal({
      settingsStore,
      uiAudio,
      onClose: () => {
        settingsModal?.unmount();
        settingsModal = null;
      },
    });
    settingsModal.mount(document.body);
  };

  const loadSelectPreviewVariant = async (
    variant: CharacterVariant,
    characterId: string = flow.config.playerCharacter ?? 'thietThuong'
  ): Promise<void> => {
    const seq = ++previewLoadSeq;
    previewReady = false;
    previewSkillPlaying = false;
    previewSlamTriggered = false;
    previewHasPrevTip = false;
    selectScreen?.setSkillPlaying(false);

    if (previewVfx) {
      previewVfx.dispose();
      previewVfx = null;
    }
    if (previewCtrl) {
      previewCtrl.dispose();
      previewCtrl = null;
    }
    if (previewModel) {
      previewModel.group.removeFromParent();
      previewModel.rig.skeleton.dispose();
      previewModel.dispose();
      previewModel = null;
    }

    try {
      const m = await createCharacterModel({ variant, characterId });
      if (disposed || seq !== previewLoadSeq || flow.state !== 'select') {
        m.group.removeFromParent();
        m.rig.skeleton.dispose();
        m.dispose();
        return;
      }
      m.group.position.set(0, 0, 0);
      m.group.rotation.y = previewYaw;
      sceneHandle.scene.add(m.group);

      const ctrl = createCharacterAnimController(m);
      ctrl.play('idle');

      const vfx = createVfxSystem();
      sceneHandle.scene.add(vfx.group);
      vfx.warmup([m]);

      previewModel = m;
      previewCtrl = ctrl;
      previewVfx = vfx;
      previewReady = true;
    } catch (err) {
      console.error('Failed to load preview character:', err);
    }
  };

  const beginLoadingMatch = async (cfg: MatchConfig): Promise<void> => {
    const seq = ++loadSeq;

    disposeSelectPreview();
    disposeMatchSession();
    unmountAllOverlays();

    loadingScreen = createLoadingScreen();
    loadingScreen.mount(document.body);
    loadingScreen.setProgress(8, 'loading.models');

    const session = createMatchSession({
      sceneHandle,
      container: document.body,
      config: cfg,
      countdownTicks: cfg.mode === 'theLucChien' || cfg.mode === 'tamLo' ? 0 : 180,
      isDebug: false,
      scriptMode: null,
      settingsStore,
      uiAudio,
      showControlsHint: !firstMatchHasRun,
      onMatchComplete: (summary) => {
        if (!disposed && flow.state === 'match') {
          flow.dispatch({ type: 'MATCH_END', result: summary });
        }
      },
    });
    matchSession = session;

    try {
      await session.loadAndWarmup((pct, stageKey) => {
        if (disposed || seq !== loadSeq) return;
        loadingScreen?.setProgress(pct, stageKey);
      });
      if (disposed || seq !== loadSeq || flow.state !== 'loading') {
        return;
      }

      // Briefly hold at 100% ("Sẵn sàng khai chiến!") so the completed bar reads cleanly after GPU warmup
      await sleepMs(450);
      if (disposed || seq !== loadSeq || flow.state !== 'loading') {
        return;
      }

      flow.dispatch({ type: 'LOAD_COMPLETE' });
    } catch (err) {
      console.error('Failed to load match:', err);
      if (!disposed && seq === loadSeq) {
        disposeMatchSession();
        flow.dispatch({ type: 'LOAD_ABORT' });
      }
    }
  };

  const startOnline = (): void => {
    if (disposed || onlineCtl) return;
    titleScreen?.unmount();
    titleScreen = null;
    onlineCtl = createOnlineController({
      sceneHandle,
      uiAudio,
      settingsStore,
      serverUrl: onlineServerUrl,
      fault: onlineFault,
      onExit: () => {
        onlineCtl?.dispose();
        onlineCtl = null;
        syncScreen('title');
      },
      onMatchActive: (active) => {
        audioPill.setPlacement(active ? 'bottom-left' : 'top-right');
        void audioEngine.playMusic(active ? 'bgm_battle' : 'bgm_menu', 1.0);
      },
    });
  };

  const syncScreen = (state: ScreenState): void => {
    if (disposed) return;

    if (state === 'title') {
      sceneHandle.setArenaMode('loiDai');
      disposeSelectPreview();
      disposeMatchSession();
      unmountAllOverlays();
      audioPill.setPlacement('top-right');
      void audioEngine.playMusic('bgm_menu', 1.0);
      titleScreen = createTitleScreen({
        uiAudio,
        onStart: () => {
          flow.dispatch({ type: 'START_FROM_TITLE' });
        },
        onOnline: startOnline,
        onOpenSettings: openSettings,
      });
      titleScreen.mount(document.body);
      return;
    }

    if (state === 'select') {
      sceneHandle.setArenaMode('loiDai');
      disposeMatchSession();
      unmountAllOverlays();
      audioPill.setPlacement('top-right');
      void audioEngine.playMusic('bgm_menu', 1.0);
      previewYaw = SELECT_MODEL_YAW;

      const scheduleSelectPreload = (cfg: MatchConfig): void => {
        if (cfg.mode !== 'tamLo') return;
        if (!selectPreloader) {
          selectPreloader = createMatchPreloader({ sceneHandle });
        }
        selectPreloader.schedule({
          mode: 'tamLo',
          characterIds: [cfg.playerCharacter ?? 'thietThuong'],
        });
      };

      selectScreen = createSelectScreen({
        initialConfig: flow.config,
        uiAudio,
        onConfigChange: (nextCfg) => {
          if (nextCfg.playerCharacter !== flow.config.playerCharacter) {
            void loadSelectPreviewVariant(nextCfg.playerVariant, nextCfg.playerCharacter ?? 'thietThuong');
          }
          flow.updateConfig(nextCfg);
          scheduleSelectPreload(nextCfg);
        },
        onPreviewSkill: () => {
          if (!previewCtrl || !previewModel || previewSkillPlaying) return;
          previewSkillPlaying = true;
          previewSlamTriggered = false;
          previewJumpTriggered = false;
          previewLandSlamTriggered = false;
          previewLandHopTriggered = false;
          previewHeavyWhooshIdx = 0;
          previewDashIdx = 0;
          previewHasPrevTip = false;
          previewCtrl.setSkillTarget(1.25);
          const chId = flow.config.playerCharacter ?? 'thietThuong';
          const previewAnim =
            chId === 'bachPhong'
              ? 'bachPhongF1'
              : chId === 'daiPhu'
              ? 'thanChuong'
              : chId === 'daoKhach'
                ? 'daoPhap'
                : chId === 'kiemKhach'
                  ? 'kiemPhap'
                  : chId === 'cungThu'
                    ? 'lienTien'
                    : chId === 'ninja'
                      ? 'nhatKichA'
                      : chId === 'quyenSu'
                        ? 'quyenLienA'
                        : 'phongLoi';
          previewCtrl.play(previewAnim, 0);
          selectScreen?.setSkillPlaying(true);
          audioEngine.playSfx('attack_voice');
          if (selectCamera) {
            const pose = selectCamera.getPose();
            if (pose.distance < 5.7) {
              selectCamera.setDesiredPose(pose.yaw, Math.max(pose.pitchDeg, 14), 5.85);
            }
          }
        },
        onBack: () => {
          flow.dispatch({ type: 'EXIT_TO_TITLE' });
        },
        onEnterMatch: (cfg) => {
          flow.dispatch({
            type: 'ENTER_MATCH',
            config: hasExplicitSeed ? cfg : { ...cfg, seed: generateOfflineMatchSeed() },
          });
        },
      });
      selectScreen.mount(document.body);
      const stageEl = selectScreen.getStageElement() ?? document.body;
      selectCamera?.dispose();
      selectCamera = createOrbitCamera(sceneHandle.camera, stageEl, {
        yaw: SELECT_CAMERA_YAW,
        pitchDeg: SELECT_CAMERA_PITCH_DEG,
        distance: SELECT_CAMERA_DISTANCE,
        target: { x: 0, y: SELECT_CAMERA_TARGET_Y, z: 0 },
        minPitchDeg: CAMERA_LIMITS.minPitchDeg,
        maxPitchDeg: CAMERA_LIMITS.maxPitchDeg,
        minDistance: CAMERA_LIMITS.minDistance,
        maxDistance: CAMERA_LIMITS.maxDistance,
        allowLeftDrag: true,
        shouldStartDrag: (target) =>
          !(target as HTMLElement | null)?.closest?.('button, [data-testid="team-lobby"]'),
        colliders: ARENA_CAMERA_COLLIDERS,
      });
      void loadSelectPreviewVariant(flow.config.playerVariant);
      scheduleSelectPreload(flow.config);
      return;
    }

    if (state === 'loading') {
      void beginLoadingMatch(flow.config);
      return;
    }

    if (state === 'match') {
      loadingScreen?.unmount();
      loadingScreen = null;
      pauseMenu?.unmount();
      pauseMenu = null;
      resultScreen?.unmount();
      resultScreen = null;

      audioPill.setPlacement('bottom-left');
      void audioEngine.playMusic('bgm_battle', 1.0);
      if (matchSession) {
        matchSession.setPaused(false);
        matchSession.startHud();
      }
      // Arm FPS clock on first rendered frame of match so async transition delay doesn't skew sec 0..1
      frameCount = 0;
      matchFirstSecondFps = null;
      matchFirstSecMaxFrameMs = 0;
      matchFirstSecFrameIdx = 0;
      matchFirstSecSpikes.length = 0;
      matchFpsSamples.length = 0;
      matchSecondBucket = 0;
      matchFpsClockArmed = true;
      return;
    }

    if (state === 'paused') {
      matchSession?.setPaused(true);
      if (!pauseMenu) {
        pauseMenu = createPauseMenu({
          uiAudio,
          onResume: () => {
            flow.dispatch({ type: 'RESUME' });
          },
          onOpenSettings: openSettings,
          onRestart: () => {
            if (!hasExplicitSeed) {
              flow.updateConfig({ seed: generateOfflineMatchSeed() });
            }
            flow.dispatch({ type: 'RESTART' });
          },
          onExitToSelect: () => {
            flow.dispatch({ type: 'EXIT_TO_SELECT' });
          },
        });
        pauseMenu.mount(document.body);
      }
      return;
    }

    if (state === 'result') {
      firstMatchHasRun = true;
      matchSession?.setPaused(true);
      pauseMenu?.unmount();
      pauseMenu = null;
      const summary = flow.lastResult;
      if (summary) {
        const localWin =
          summary.mode === 'theLucChien' || summary.mode === 'tamLo'
            ? summary.winnerTeam === flow.config.playerTeam
            : summary.winner === 0;
        const localLose =
          summary.mode === 'theLucChien' || summary.mode === 'tamLo'
            ? summary.winnerTeam !== null && summary.winnerTeam !== flow.config.playerTeam
            : summary.winner === 1;
        if (localWin) {
          void audioEngine.playMusic('victory', 1.0);
        } else if (localLose) {
          void audioEngine.playMusic('defeat', 1.0);
        } else {
          audioEngine.stopMusic(1.0);
        }
        resultScreen = createResultScreen({
          summary,
          uiAudio,
          onRematch: () => {
            if (!hasExplicitSeed) {
              flow.updateConfig({ seed: generateOfflineMatchSeed() });
            }
            flow.dispatch({ type: 'RESTART' });
          },
          onExitToSelect: () => {
            flow.dispatch({ type: 'EXIT_TO_SELECT' });
          },
        });
        resultScreen.mount(document.body);
      }
    }
  };

  const unsubFlow = flow.subscribe((snap) => {
    syncScreen(snap.state);
  });

  const unsubSettings = settingsStore.subscribe((next) => {
    sceneHandle.setQuality(next.quality);
  });

  const onWindowKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.key !== 'Escape') return;
    if (settingsModal) {
      uiAudio.playClick();
      settingsModal.unmount();
      settingsModal = null;
      return;
    }
    if (flow.state === 'match') {
      uiAudio.playClick();
      flow.dispatch({ type: 'PAUSE' });
    } else if (flow.state === 'paused') {
      if (pauseMenu?.dismissConfirm()) {
        return;
      }
      uiAudio.playClick();
      flow.dispatch({ type: 'RESUME' });
    }
  };
  window.addEventListener('keydown', onWindowKeyDown);

  const debugState: GameDebugState & {
    readonly online: OnlineController['debugInfo'] | null;
    readonly hashAt: (tick: number) => number | null;
    readonly scene: THREE.Scene;
    readonly renderer: THREE.WebGLRenderer;
    readonly quality: string;
    readonly ssaoEnabled: boolean;
    readonly shadowMapSize: number;
    readonly firstSecondFps: number | null;
    readonly avgMatchFps: number | null;
  } = Object.freeze({
    get ready() {
      if (onlineCtl) return onlineCtl.matchSession ? onlineCtl.matchSession.ready : true;
      if (flow.state === 'title') return true;
      if (flow.state === 'select') return previewReady;
      if (flow.state === 'loading') return false;
      return matchSession?.ready ?? false;
    },
    get flowState() {
      return onlineCtl ? `online-${onlineCtl.state}` : flow.state;
    },
    get online() {
      return onlineCtl ? onlineCtl.debugInfo : null;
    },
    hashAt(tick: number): number | null {
      return onlineCtl ? onlineCtl.hashAt(tick) : null;
    },
    get net(): NetDebugStats | null {
      return onlineCtl ? onlineCtl.net : null;
    },
    get confirmedHash(): number | null {
      return onlineCtl ? onlineCtl.confirmedHash : null;
    },
    get fps() {
      return currentFps;
    },
    get firstSecondFps() {
      return matchFirstSecondFps;
    },
    get firstSecMaxFrameMs() {
      return Math.round(matchFirstSecMaxFrameMs * 10) / 10;
    },
    get firstSecSpikes() {
      return matchFirstSecSpikes.slice();
    },
    get avgMatchFps() {
      if (matchFpsSamples.length === 0) return null;
      const sum = matchFpsSamples.reduce((a, b) => a + b, 0);
      return Math.round((sum / matchFpsSamples.length) * 10) / 10;
    },
    get drawCalls() {
      return sceneHandle.getDrawCalls();
    },
    get triangles() {
      return sceneHandle.getTriangles();
    },
    get scene() {
      return sceneHandle.scene;
    },
    get renderer() {
      return sceneHandle.renderer;
    },
    get sceneObjects() {
      return sceneHandle.scene.children.length;
    },
    get quality() {
      return sceneHandle.getQuality();
    },
    get ssaoEnabled() {
      return sceneHandle.isSsaoEnabled();
    },
    get shadowMapSize() {
      return sceneHandle.getShadowMapSize();
    },
    get camera() {
      if (onlineCtl?.matchSession) {
        return onlineCtl.matchSession.cameraPose;
      }
      if (matchSession) {
        return matchSession.cameraPose;
      }
      if (flow.state === 'select' && selectCamera) {
        return selectCamera.getPose();
      }
      return {
        yaw: titleYaw,
        pitchDeg: 20,
        distance: 22.5,
        target: { x: titleFocus.x, y: titleFocus.y, z: titleFocus.z },
      };
    },
    get sim() {
      return (onlineCtl?.matchSession ?? matchSession)?.simDebugState ?? null;
    },
  });

  Object.defineProperty(window, '__game', {
    value: debugState,
    writable: false,
    configurable: true,
    enumerable: true,
  });

  // Initial state mount
  if (isQuick) {
    flow.dispatch({
      type: 'QUICK_START',
      config: {
        opponentKind,
        aiDifficulty,
        opponentPotions,
        seed,
        // Dev/test: ?char=cungThu&opp=ninja&blue=a,b,c,d&red=a,b,c,d,e (sim character ids).
        ...(searchParams.get('char') ? { playerCharacter: searchParams.get('char')! } : {}),
        ...(searchParams.get('opp') ? { opponentCharacter: searchParams.get('opp')! } : {}),
        ...(searchParams.get('blue') ? { blueBotCharacters: searchParams.get('blue')!.split(',') } : {}),
        ...(searchParams.get('red') ? { redBotCharacters: searchParams.get('red')!.split(',') } : {}),
        ...(searchParams.get('mode') === 'team'
          ? {
              mode: 'team' as const,
              teamSize: Math.max(1, Math.min(5, Math.round(parseNumberParam(searchParams, 'size', 5)))) as 1 | 2 | 3 | 4 | 5,
            }
          : searchParams.get('mode') === 'tamLo'
            ? {
                mode: 'tamLo' as const,
                playerTeam: (searchParams.get('team') === '1' ? 1 : 0) as 0 | 1,
                playerVariant: (searchParams.get('team') === '1' ? 'crimson' : 'azure') as 'azure' | 'crimson',
              }
            : searchParams.get('mode') === 'theLucChien'
            ? {
                mode: 'theLucChien' as const,
                playerTeam: (searchParams.get('team') === '1' ? 1 : 0) as 0 | 1,
                playerVariant: (searchParams.get('team') === '1' ? 'crimson' : 'azure') as 'azure' | 'crimson',
                ...(searchParams.has('size')
                  ? { tlcTeamSize: Math.max(1, Math.min(18, Math.round(parseNumberParam(searchParams, 'size', 18)))) }
                  : {}),
              }
            : {}),
      },
    });
  } else {
    syncScreen('title');
    if (wasRecoveredFromCrash()) {
      showNotice('low-memory-notice', t('app.lowMemoryNotice'), 8000);
    }
    // Page refresh / dropped tab: rejoin the previous online room or match with the sessionStorage token.
    if (readSavedOnlineSession(onlineServerUrl)) startOnline();
  }

  let rafId = 0;
  let lastFrameTime = performance.now();

  const animate = (now: number): void => {
    if (disposed) return;

    const rawDt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    const dt = Math.min(rawDt, 0.1);

    const st = flow.state;
    if (onlineCtl?.matchSession) {
      onlineCtl.stepFrame(rawDt, currentFps);
    } else if (st === 'title') {
      titleYaw += dt * 0.11;
      const dist = 22.5;
      const pitchRad = THREE.MathUtils.degToRad(20);
      sceneHandle.camera.position.set(
        titleFocus.x + dist * Math.cos(pitchRad) * Math.sin(titleYaw),
        titleFocus.y + dist * Math.sin(pitchRad),
        titleFocus.z + dist * Math.cos(pitchRad) * Math.cos(titleYaw)
      );
      sceneHandle.camera.lookAt(titleFocus);
      sceneHandle.update(dt, titleFocus);
    } else if (st === 'select') {
      selectCamera?.update(dt);

      if (previewCtrl && previewModel) {
        previewCtrl.update(dt);
        if (previewSkillPlaying && previewVfx) {
          // Keep phongLoi showcase centered on the stage ("tại chỗ") at any drag rotation
          previewModel.group.position.set(0, 0, 0);
          previewModel.group.updateMatrixWorld(true);
          previewModel.rig.boneMap.hips.getWorldPosition(previewHipsWorld);
          previewModel.group.position.set(-previewHipsWorld.x * 0.72, 0, -previewHipsWorld.z * 0.72);
          previewModel.group.updateMatrixWorld(true);

          previewModel.weaponTip.getWorldPosition(previewTipWorld);
          previewBaseWorld.copy(previewBaseLocal).applyMatrix4(previewModel.rig.boneMap.weapon.matrixWorld);
          if (previewHasPrevTip && dt > 1e-5) {
            const spd = previewPrevTip.distanceTo(previewTipWorld) / dt;
            if (spd > 7.5) {
              previewVfx.pushBladeTrailSample(0, previewBaseWorld, previewTipWorld);
            }
          }
          previewPrevTip.copy(previewTipWorld);
          previewHasPrevTip = true;

          const curTick = previewCtrl.currentTick;
          const isPhongLoiPreview = previewCtrl.currentAnim === 'phongLoi';
          if (isPhongLoiPreview) {
            while (
              previewDashIdx < PREVIEW_DASH_START_TICKS.length &&
              curTick >= PREVIEW_DASH_START_TICKS[previewDashIdx]!
            ) {
              audioEngine.playSfx('dash');
              previewDashIdx += 1;
            }
            while (
              previewHeavyWhooshIdx < PREVIEW_HEAVY_WHOOSH_TICKS.length &&
              curTick >= PREVIEW_HEAVY_WHOOSH_TICKS[previewHeavyWhooshIdx]!
            ) {
              audioEngine.playSfx('whoosh_heavy');
              previewHeavyWhooshIdx += 1;
            }
            if (!previewJumpTriggered && curTick >= 55.2) {
              previewJumpTriggered = true;
              audioEngine.playSfx('jump');
            }
            if (!previewSlamTriggered && curTick >= 66) {
              previewSlamTriggered = true;
              previewVfx.triggerSlam66(previewTipWorld.x, previewTipWorld.z);
              audioEngine.playSfx('slam');
            }
            if (!previewLandSlamTriggered && curTick >= 66.0) {
              previewLandSlamTriggered = true;
              audioEngine.playSfx('land');
            }
            if (!previewLandHopTriggered && curTick >= 100.0) {
              previewLandHopTriggered = true;
              audioEngine.playSfx('land');
            }
          }
          if (curTick >= previewCtrl.getTickLength() - 0.8) {
            previewSkillPlaying = false;
            previewModel.group.position.set(0, 0, 0);
            previewCtrl.play('idle');
            selectScreen?.setSkillPlaying(false);
          }
        } else {
          previewModel.group.position.set(0, 0, 0);
        }
        previewVfx?.update(dt, sceneHandle.camera);
      }

      sceneHandle.update(dt, selectCamera ? selectCamera.getTarget() : previewFocus);
    } else if (st === 'loading') {
      // During shader/VFX warmup inside Loading, avoid competing with loadAndWarmup renders
      // by only clearing/rendering the arena gently if no models are attached yet
      if (!matchSession) {
        sceneHandle.update(dt, titleFocus);
      }
    } else if ((st === 'match' || st === 'paused' || st === 'result') && matchSession) {
      if (st === 'match' && matchFpsClockArmed) {
        matchFpsClockArmed = false;
        fpsWindowStart = now;
        matchStartMs = now;
        frameCount = 0;
        const t0 = performance.now();
        matchSession.stepFrame(rawDt, currentFps, firstMatchElapsedSec);
        const stepMs0 = performance.now() - t0;
        if (stepMs0 > 20) {
          matchFirstSecSpikes.push({
            idx: 0,
            dtMs: Math.round(rawDt * 10000) / 10,
            stepMs: Math.round(stepMs0 * 10) / 10,
          });
        }
      } else {
        const t0 = performance.now();
        if (st === 'match' && !firstMatchHasRun && matchSession.ready) {
          firstMatchElapsedSec += dt;
        }
        matchSession.stepFrame(rawDt, currentFps, firstMatchElapsedSec);
        const stepMs = performance.now() - t0;
        if (st === 'match' && matchFirstSecondFps === null) {
          matchFirstSecFrameIdx += 1;
          const frameMs = rawDt * 1000;
          if (frameMs > matchFirstSecMaxFrameMs) {
            matchFirstSecMaxFrameMs = frameMs;
          }
          if (frameMs > 30 || stepMs > 25) {
            matchFirstSecSpikes.push({
              idx: matchFirstSecFrameIdx,
              dtMs: Math.round(frameMs * 10) / 10,
              stepMs: Math.round(stepMs * 10) / 10,
            });
          }
        }
      }
    }

    frameCount += 1;
    const elapsedMs = now - fpsWindowStart;
    if (elapsedMs >= 1000) {
      currentFps = Math.round((frameCount * 1000) / elapsedMs);
      if (st === 'match' && matchSession?.ready) {
        matchSecondBucket += 1;
        if (matchFirstSecondFps === null && now - matchStartMs >= 900) {
          matchFirstSecondFps = currentFps;
        }
        if (matchSecondBucket >= 1) {
          matchFpsSamples.push(currentFps);
        }
      }
      frameCount = 0;
      fpsWindowStart = now;
    }

    rafId = requestAnimationFrame(animate);
  };

  rafId = requestAnimationFrame(animate);

  return () => {
    disposed = true;
    loadSeq += 1;
    cancelAnimationFrame(rafId);
    window.removeEventListener('keydown', onWindowKeyDown);
    unsubFlow();
    unsubSettings();
    onlineCtl?.dispose();
    onlineCtl = null;
    settingsModal?.unmount();
    settingsModal = null;
    unmountAllOverlays();
    disposeSelectPreview();
    disposeMatchSession();
    audioPill.unmount();
    uiAudio.dispose();
    sceneHandle.dispose();
  };
}
