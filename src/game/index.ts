export type GamePhase = 'bootstrap' | 'match';

export interface GameSessionInfo {
  readonly phase: GamePhase;
}

export function createGameSessionInfo(): GameSessionInfo {
  return { phase: 'match' };
}

export {
  computeOpponentCommands,
  createAiController,
  extractAiObservation,
  type AiController,
  type AiDecisionMetrics,
  type AiObservation,
  type AiOpponentView,
  type AiSelfView,
  type OpponentPolicyMode,
} from './ai';
export {
  AI_DIFFICULTY_CONFIG,
  type AiLevelConfig,
  type AiMovementStyle,
  type AiNormalAttackStyle,
} from './aiConfig';
export {
  runAiPairSimulation,
  type AiSimPairResult,
  type RunAiMatchOptions,
} from './aiSim';
export { createAiRng, type AiRng } from './aiRng';
export { mountGameApp } from './app';
export {
  ONLINE_DEFAULT_SERVER,
  createOnlineController,
  readSavedOnlineSession,
  resolveOnlineServerUrl,
  type OnlineController,
} from './onlineController';
export {
  ARENA_CAMERA_COLLIDERS,
  CAMERA_LIMITS,
  computeAutoElevatedTargetY,
  createOrbitCamera,
  raycastCameraColliders,
  type CameraBoxCollider,
  type CameraCollider,
  type CameraCylinderCollider,
  type OrbitCameraHandle,
  type OrbitCameraOptions,
  type OrbitCameraPose,
} from './camera';
export { createMatchDebugHud, type MatchDebugHudHandle, type SimHudMetrics } from './debugHud';
export {
  DEFAULT_MATCH_CONFIG,
  createFlowMachine,
  generateOfflineMatchSeed,
  getOpponentVariant,
  parseAiDifficultyParam,
  type AiDifficulty,
  type CharacterId,
  type FighterMatchStats,
  type FlowEvent,
  type FlowListener,
  type FlowMachine,
  type FlowSnapshot,
  type MatchConfig,
  type MatchResultSummary,
  type MatchRoundOption,
  type OpponentKind,
  type ScreenState,
} from './flow';
export {
  RIGHT_CLICK_MAX_DURATION_MS,
  RIGHT_CLICK_MAX_MOVE_PX,
  classifyClickOrDrag,
  createMatchInput,
  createRightPointerClassifier,
  type ClickOrDragInput,
  type MatchInputHandle,
  type MatchInputOptions,
  type PointerGestureKind,
  type RightPointerClassifier,
} from './input';
export { createArenaMarkers, type ArenaMarkersHandle } from './markers';
export {
  FIXED_DT,
  MAX_STEPS_PER_FRAME,
  createFixedStepAccumulator,
  createMatchSession,
  mountArenaMatch,
  type FixedStepAccumulator,
  type GameDebugState,
  type GameSimDebugState,
  type MatchSessionHandle,
  type MatchSessionOptions,
  type SimEventCounters,
} from './match';
export {
  createMatchPresenter,
  pickNguTinhVfxTargets,
  shouldPlayKepSfx,
  type FighterPoseSample,
  type MatchPresenterHandle,
} from './presenter';
export {
  SCRIPT_DURATION_TICKS,
  createScriptRunner,
  type DebugScriptMode,
  type ScriptRunner,
} from './scripts';
export {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  createSettingsStore,
  loadSettings,
  sanitizeSettings,
  saveSettings,
  type GameSettings,
  type SettingsListener,
  type SettingsStore,
} from './settings';
export { createMatchStatsTracker, type MatchStatsTracker } from './stats';
