import * as THREE from 'three';
import { tamLoGroundHeight } from '../render/arena/tamLoHeight';
import { generateTamLoObjectPortraits } from '../render/portraits/objectPortraits';
import { getSharedAudioEngine } from '../audio';
import { formatOpponentDisplayName, formatTeamBotDisplayName, t } from '../i18n';
import {
  ARENA_TEXTURE_KEYS,
  createArenaScene,
  createCombatOverlay,
  createCharacterModel,
  createTamLoEntities,
  createVfxSystem,
  getSurfaceTextures,
  hasSurfaceTextures,
  preloadCharacterAssets,
  preloadDefaultCharacterAnims,
  preloadTamLoModels,
  renderCharacterPortrait,
  type ArenaSceneHandle,
  type CharacterAnimController,
  type CharacterAnimName,
  type CharacterModelHandle,
  type CharacterVariant,
  type TamLoEntitiesHandle,
  type TextureKey,
  type VfxSystemHandle,
} from '../render';
import { createCharacterAnimController } from '../render/character';
import {
  ROLLBACK_SMOOTH_DURATION_SEC,
  ROLLBACK_SMOOTH_THRESHOLD_M,
  createBrowserWsConnection,
  createNetMatchClient,
  parseNetFaultParams,
  type LobbyRoomView,
  type NetDebugStats,
  type NetMatchClient,
  type NetStepCallbacks,
  type RoomInfoPayload,
  type WireFighterInit,
} from '../net';
import { DEFAULT_GAME_SPEED, SIM_TICK_RATE, TLC_TEAM_SIZE, WARMUP_TICKS, getGameSpeed, setGameSpeed, ticksPerShownSecond } from '../sim/config';
import { pAdd, pNow, perf } from './perfProbe';
import { bossExtraRadius } from '../sim/entity';
import { finalizeFighterDeath } from '../sim/combat';
import {
  buildTheLucChienRoster,
  createTamLoWorld,
  createTheLucChienWorld,
  createWorld,
  findAnyCombatTarget,
  findCombatTarget,
  hashWorld,
  isActorActive,
  isGateOpen,
  recomputeTamLoVision,
  snapshot,
  step,
} from '../sim';
import { SPECTATOR_VIEWER_ID, createFullSightView, cycleWatchedFighter } from './spectate';
import { createTamLoMinion } from '../sim/tamLo/tamLo';
import { setForcedProcs } from '../sim/procs';
import { DEFAULT_CHARACTER_ID, getCharacter, isCharacterSelectable, listAllCharacters } from '../sim/characters';
import { getSkill } from '../sim/skills';
import type {
  Command,
  FighterInit,
  FighterTier,
  MatchPhase,
  SimConfig,
  SimEvent,
  SimMatchMode,
  TeamId,
  TlcRosterSlot,
  World,
} from '../sim/types';
import {
  createCountdownOverlay,
  createMatchHud,
  createSpectatorBar,
  createTouchControls,
  type SpectatorBarHandle,
  type TouchControlsHandle,
  createRoundSummaryScreen,
  createUiAudioController,
  type CountdownOverlayHandle,
  type MatchHudHandle,
  type RoundSummaryScreenHandle,
  type UiAudioController,
} from '../ui';
import {
  computeOpponentCommands,
  createAiController,
  type AiController,
  type OpponentPolicyMode,
} from './ai';
import { runAiBatch } from './aiBatch';
import {
  ARENA_CAMERA_COLLIDERS,
  CAMERA_LIMITS,
  TAM_LO_CAMERA_LIMITS,
  TLC_CAMERA_COLLIDERS,
  computeCameraGroundFrustumMetrics,
  createOrbitCamera,
  type OrbitCameraHandle,
  type OrbitCameraPose,
} from './camera';
import { isActorVisibleToTeam, isTargetVisibleToFighter } from '../sim/tamLo/vision';
import { findTamLoWardByTargetId } from '../sim/tamLo/wards';
import { createMatchDebugHud, type MatchDebugHudHandle } from './debugHud';
import { isQualitySetting } from '../render/adaptiveQuality';
import { markHeavyLoad } from '../render/deviceTier';
import { skipWhenHidden } from '../render/matrixUpdate';
import { createStatsOverlay } from './statsOverlay';
import { createPerfProbe } from './deviceProbe';
import { createRoundStatsTracker, type RoundStatsSnapshot } from './roundStats';
import {
  DEFAULT_MATCH_CONFIG,
  getOpponentVariant,
  parseAiDifficultyParam,
  type AiDifficulty,
  type MatchConfig,
  type MatchResultSummary,
  type OpponentKind,
} from './flow';
import {
  DEFAULT_PICK_HALF_EXTENT_XZ,
  DEFAULT_PICK_HEIGHT_M,
  RIGHT_CLICK_MAX_MOVE_PX,
  createMatchInput,
} from './input';
import { createArenaMarkers } from './markers';
import { createOnlineCueFilter } from './onlineCueFilter';
import { buildTamLoMatchRoster } from './tamLoRoster';
import { createMatchPresenter, type FighterPickBounds, type FighterPoseSample } from './presenter';
import { createScriptRunner, type DebugScriptMode } from './scripts';
import { getBalanceSetting } from './balanceSettings';
import { createSettingsStore, type SettingsStore } from './settings';
import { createSituationRecorder } from './situationReport';
import { createMatchStatsTracker } from './stats';

export const FIXED_DT = 1 / SIM_TICK_RATE;
export const MAX_STEPS_PER_FRAME = 5;

export interface FixedStepAccumulator {
  readonly accumulator: number;
  advance(deltaSeconds: number, onStep: () => void): number;
  reset(): void;
}

/**
 * Deterministic 60Hz fixed-step accumulator capped at 5 steps per render frame.
 * Clamps frame delta so backgrounding a browser tab never fast-forwards the match.
 */
export function createFixedStepAccumulator(
  fixedDt: number = FIXED_DT,
  maxStepsPerFrame: number = MAX_STEPS_PER_FRAME
): FixedStepAccumulator {
  let acc = 0;

  return {
    get accumulator(): number {
      return acc;
    },
    advance(deltaSeconds: number, onStep: () => void): number {
      const maxDelta = fixedDt * maxStepsPerFrame;
      const clampedDt = Math.min(Math.max(0, deltaSeconds), maxDelta);
      acc += clampedDt;

      let steps = 0;
      while (acc >= fixedDt && steps < maxStepsPerFrame) {
        onStep();
        acc -= fixedDt;
        steps += 1;
      }

      if (steps >= maxStepsPerFrame && acc >= fixedDt) {
        acc = fixedDt * 0.99;
      }

      return acc / fixedDt;
    },
    reset(): void {
      acc = 0;
    },
  };
}

export interface SimEventCounters {
  hit: number;
  kep: number;
  kepRelease: number;
  kepLost: number;
  cancel: number;
  whiff: number;
  commit: number;
  castStart: number;
  potion: number;
  death: number;
  damageDealt: [number, number];
}

export interface GameSimDebugState {
  readonly tick: number;
  readonly round: number;
  readonly phase: MatchPhase;
  readonly scores: readonly [number, number];
  readonly winner: number | null;
  readonly script: DebugScriptMode | null;
  readonly scriptDone: boolean;
  readonly scriptTicks: number;
  readonly opponentKind: OpponentKind;
  readonly aiDifficulty: AiDifficulty;
  readonly hit: number;
  readonly kep: number;
  readonly kepRelease: number;
  readonly kepLost: number;
  readonly cancel: number;
  readonly whiff: number;
  readonly kepWindow: boolean;
  readonly totalDamage: number;
  readonly counts: {
    readonly hit: number;
    readonly kep: number;
    readonly kepRelease: number;
    readonly kepLost: number;
    readonly cancel: number;
    readonly whiff: number;
    readonly commit: number;
    readonly castStart: number;
    readonly potion: number;
    readonly death: number;
    readonly damageDealt: readonly [number, number];
  };
  readonly recentEvents: readonly SimEvent[];
  readonly anims: readonly [CharacterAnimName, CharacterAnimName];
  readonly snapshot: ReturnType<typeof JSON.parse>;
  readonly snapshotJson: string;
}

export interface GameDebugState {
  readonly ready: boolean;
  readonly flowState?: string;
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly sceneObjects?: number;
  readonly listenerCount?: number;
  readonly camera: OrbitCameraPose;
  readonly sim: GameSimDebugState | null;
  readonly net?: NetDebugStats | null;
  readonly confirmedHash?: number | null;
}

function parseNumberParam(params: URLSearchParams, key: string, fallback: number): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseScriptParam(params: URLSearchParams): DebugScriptMode | null {
  const raw = params.get('script');
  if (raw === 'kep' || raw === 'chay') return raw;
  return null;
}

function createInitialCounters(): SimEventCounters {
  return {
    hit: 0,
    kep: 0,
    kepRelease: 0,
    kepLost: 0,
    cancel: 0,
    whiff: 0,
    commit: 0,
    castStart: 0,
    potion: 0,
    death: 0,
    damageDealt: [0, 0],
  };
}

function cloneCounters(c: SimEventCounters): SimEventCounters {
  return {
    hit: c.hit,
    kep: c.kep,
    kepRelease: c.kepRelease,
    kepLost: c.kepLost,
    cancel: c.cancel,
    whiff: c.whiff,
    commit: c.commit,
    castStart: c.castStart,
    potion: c.potion,
    death: c.death,
    damageDealt: [c.damageDealt[0], c.damageDealt[1]],
  };
}

function copyCounters(dst: SimEventCounters, src: SimEventCounters): void {
  dst.hit = src.hit;
  dst.kep = src.kep;
  dst.kepRelease = src.kepRelease;
  dst.kepLost = src.kepLost;
  dst.cancel = src.cancel;
  dst.whiff = src.whiff;
  dst.commit = src.commit;
  dst.castStart = src.castStart;
  dst.potion = src.potion;
  dst.death = src.death;
  dst.damageDealt[0] = src.damageDealt[0];
  dst.damageDealt[1] = src.damageDealt[1];
}

function recordEvents(
  counters: SimEventCounters,
  recentEvents: SimEvent[],
  events: readonly SimEvent[],
  fighterTeams: ReadonlyMap<number, TeamId>
): void {
  for (const ev of events) {
    recentEvents.push(ev);
    if (recentEvents.length > 20) {
      recentEvents.shift();
    }
    switch (ev.type) {
      case 'hit':
        counters.hit += 1;
        if (!ev.evaded) {
          const team = fighterTeams.get(ev.actor);
          if (team === 0 || team === 1) {
            counters.damageDealt[team] += ev.dmg;
          }
        }
        break;
      case 'kep':
        counters.kep += 1;
        break;
      case 'kepRelease':
        counters.kepRelease += 1;
        break;
      case 'kepLost':
        counters.kepLost += 1;
        break;
      case 'cancel':
        counters.cancel += 1;
        break;
      case 'whiff':
        counters.whiff += 1;
        break;
      case 'commit':
        counters.commit += 1;
        break;
      case 'castStart':
        counters.castStart += 1;
        break;
      case 'potion':
        counters.potion += 1;
        break;
      case 'death':
        counters.death += 1;
        break;
    }
  }
}

export interface OnlineMatchBinding {
  readonly client: NetMatchClient;
  readonly localFighterId: number;
  readonly fighters: readonly WireFighterInit[];
  readonly seed: number;
  readonly config: SimConfig;
}

export interface MatchSessionOptions {
  readonly sceneHandle: ArenaSceneHandle;
  readonly container: HTMLElement;
  readonly config: MatchConfig;
  readonly countdownTicks: number;
  readonly isDebug: boolean;
  readonly scriptMode: DebugScriptMode | null;
  readonly settingsStore?: SettingsStore;
  readonly uiAudio?: UiAudioController;
  readonly showControlsHint?: boolean;
  readonly initialYaw?: number;
  readonly initialPitchDeg?: number;
  readonly initialDistance?: number;
  readonly online?: OnlineMatchBinding;
  readonly onMatchComplete?: (summary: MatchResultSummary) => void;
}

export interface MatchSessionHandle {
  readonly ready: boolean;
  readonly simDebugState: GameSimDebugState;
  readonly cameraPose: OrbitCameraPose;
  loadAndWarmup(onProgress?: (pct: number, stageKey: string) => void): Promise<void>;
  startHud(): void;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  /** 100: offline only: the paused moment + the bots' last 20s of decisions as text. */
  readonly getSituation?: () => string;
  stepFrame(rawDt: number, fps: number, firstMatchElapsedSec: number): void;
  dispose(): void;
}

export interface MatchParticipantSpec {
  readonly init: FighterInit;
  readonly variant: CharacterVariant;
  readonly aiDifficulty: AiDifficulty | null;
}

export function tlcTierToAiDifficulty(tier: FighterTier): AiDifficulty | null {
  if (tier === 'human') return null;
  if (tier === 'superHard' || tier === 'hard') return 'hard';
  if (tier === 'easy') return 'easy';
  return 'normal';
}

export function buildMatchParticipants(
  config: MatchConfig,
  playerDisplayName: string,
  opponentDisplayName: string,
  playerVariant: CharacterVariant,
  opponentVariant: CharacterVariant
): MatchParticipantSpec[] {
  const pick = (id: string | undefined): string =>
    id !== undefined && isCharacterSelectable(id) ? id : DEFAULT_CHARACTER_ID;
  // 99: watching: no human in any roster, and a bot takes the player's own place in the arena modes.
  const spectate = config.spectate === true;
  const player = pick(config.playerCharacter);
  const botChar = (team: 0 | 1, slot: number): string =>
    pick(team === 0 ? config.blueBotCharacters[slot] : config.redBotCharacters[slot]);
  if (config.mode === 'tamLo') {
    const roster = buildTamLoMatchRoster(
      spectate
        ? []
        : [
            {
              id: 0,
              teamId: config.playerTeam,
              characterId: player,
              name: playerDisplayName,
              ...(config.playerSubSkills ? { subSkills: config.playerSubSkills } : {}),
            },
          ],
      config.seed,
      config.aiDifficulty
    );
    return roster.map((slot) => ({
      init: {
        id: slot.id,
        teamId: slot.teamId,
        name: slot.name,
        characterId: slot.characterId,
        tier: slot.tier,
        x: slot.spawn.x,
        z: slot.spawn.z,
        facing: slot.spawn.facing,
        ...(slot.subSkills ? { subSkills: slot.subSkills } : {}),
      },
      variant: slot.teamId === 0 ? 'azure' : 'crimson',
      aiDifficulty: slot.isHuman ? null : config.aiDifficulty,
    }));
  }
  if (config.mode === 'theLucChien') {
    const tlcSize = Math.max(1, Math.min(TLC_TEAM_SIZE, Math.round(config.tlcTeamSize ?? TLC_TEAM_SIZE)));
    const roster = buildTheLucChienRoster(
      spectate ? [] : [{ id: 0, teamId: config.playerTeam, characterId: player, name: playerDisplayName }],
      config.seed,
      tlcSize
    );
    return roster.map((slot) => ({
      init: {
        id: slot.id,
        teamId: slot.teamId,
        name: slot.name,
        characterId: slot.characterId,
        tier: slot.tier,
        x: slot.spawn.x,
        z: slot.spawn.z,
        facing: slot.spawn.facing,
      },
      variant: slot.teamId === 0 ? 'azure' : 'crimson',
      aiDifficulty: tlcTierToAiDifficulty(slot.tier),
    }));
  }
  if (config.mode !== 'team') {
    return [
      {
        init: {
          id: 0,
          teamId: 0,
          name: playerDisplayName,
          characterId: player,
          ...(spectate ? { tier: config.aiDifficulty } : {}),
        },
        variant: playerVariant,
        aiDifficulty: spectate ? config.aiDifficulty : null,
      },
      {
        init: {
          id: 1,
          teamId: 1,
          name: opponentDisplayName,
          characterId: pick(config.opponentCharacter),
          ...(spectate || config.opponentKind === 'ai' ? { tier: config.aiDifficulty } : {}),
        },
        variant: opponentVariant,
        aiDifficulty: spectate || config.opponentKind === 'ai' ? config.aiDifficulty : null,
      },
    ];
  }

  const size = config.teamSize;
  const list: MatchParticipantSpec[] = [];

  // Team Blue (teamId = 0, player at id = 0)
  list.push({
    init: spectate
      ? {
          id: 0,
          teamId: 0,
          name: formatTeamBotDisplayName(config.aiDifficulty, 1, 0),
          characterId: player,
          tier: config.aiDifficulty,
        }
      : { id: 0, teamId: 0, name: playerDisplayName, characterId: player },
    variant: 'azure',
    aiDifficulty: spectate ? config.aiDifficulty : null,
  });
  for (let i = 1; i < size; i += 1) {
    const diff = config.blueAiDifficulties[i - 1] ?? 'normal';
    list.push({
      init: { id: i, teamId: 0, name: formatTeamBotDisplayName(diff, i + 1, 0), characterId: botChar(0, i - 1), tier: diff },
      variant: 'azure',
      aiDifficulty: diff,
    });
  }

  // Team Red (teamId = 1)
  for (let j = 0; j < size; j += 1) {
    const id = size + j;
    const diff = config.redAiDifficulties[j] ?? 'normal';
    list.push({
      init: { id, teamId: 1, name: formatTeamBotDisplayName(diff, j + 1, 1), characterId: botChar(1, j), tier: diff },
      variant: 'crimson',
      aiDifficulty: diff,
    });
  }

  return list;
}

/** 28: minimap move "+" lifetime (ms), the grace before the sim shows the order, and the destination match radius (m). */
const MINIMAP_DEST_MAX_MS = 6000;
const MINIMAP_DEST_GRACE_MS = 400;
const MINIMAP_DEST_MATCH_M = 2;

export interface MatchCameraResetPose {
  readonly yaw: number;
  readonly pitchDeg: number;
  readonly distance: number;
}

/**
 * Synchronizes the match camera with local fighter survival state:
 * - Dead local fighter: switches to free camera at the exact current pose (never jumps to another player).
 * - Alive local fighter: exits free camera (snapping to the respawned character) and tracks the local fighter.
 * - 28 Tam Lộ minimap look (`lookAt`, render only, never the sim): alive -> the camera looks there instead of the
 *   hero while the minimap pan is held; dead -> the free camera jumps there. Cleared -> following resumes.
 */
export function syncMatchCamera(
  orbitCamera: OrbitCameraHandle,
  world: World,
  localPlayerId: number,
  getPos: (id: number) => { readonly x: number; readonly z: number },
  roundResetPose?: MatchCameraResetPose,
  lookAt?: { readonly x: number; readonly z: number } | null,
  forceFreeCam?: boolean
): boolean {
  const localPlayer = world.fighters.find((f) => f.id === localPlayerId) ?? world.fighters[0];
  const isFactionEndFreeCam =
    world.phase === 'matchEnd' && (world.config.mode === 'tamLo' || world.config.mode === 'theLucChien');
  // 14b: in TLC respawnHidden returns camera to spawn X (player can move there); dead keeps free cam everywhere.
  const localDead =
    localPlayer.state === 'dead' || (localPlayer.hp <= 0 && localPlayer.state !== 'respawnHidden');
  if (localDead || isFactionEndFreeCam || forceFreeCam) {
    if (!orbitCamera.isFreeMode()) {
      orbitCamera.setFreeMode(true);
    }
    return true;
  }

  const wasFree = orbitCamera.isFreeMode();
  if (wasFree) {
    orbitCamera.setFreeMode(false);
  }
  if (lookAt) {
    orbitCamera.setTarget(lookAt.x, CAMERA_LIMITS.lowTargetY, lookAt.z, true);
    return false;
  }
  const pos = getPos(localPlayer.id);
  orbitCamera.setTarget(pos.x, CAMERA_LIMITS.lowTargetY, pos.z, wasFree);
  if (wasFree && roundResetPose) {
    orbitCamera.setPose(roundResetPose.yaw, roundResetPose.pitchDeg, roundResetPose.distance);
  }
  return false;
}

export interface MatchPreloadTarget {
  readonly mode: SimMatchMode;
  readonly characterIds: readonly string[];
}

export interface MatchPreloadLoader {
  preloadDefaultAnims(): Promise<void>;
  preloadCharacter(characterId: string): Promise<void>;
  preloadTexture(key: TextureKey): void;
  preloadArena(mode: SimMatchMode): void;
  preloadTamLo?(): Promise<void>;
  preloadAudio?(): Promise<void>;
}

export interface MatchPreloaderOptions {
  readonly sceneHandle?: ArenaSceneHandle;
  readonly loader?: MatchPreloadLoader;
  readonly textureKeys?: readonly TextureKey[];
  readonly scheduleIdle?: (cb: () => void) => () => void;
}

export interface MatchPreloaderStats {
  readonly loadedCharacters: readonly string[];
  readonly loadedArenas: readonly SimMatchMode[];
  readonly loadedTextures: readonly TextureKey[];
  readonly pending: number;
}

export interface MatchPreloaderHandle {
  schedule(target: MatchPreloadTarget): void;
  pause(): void;
  whenIdle(): Promise<void>;
  getStats(): MatchPreloaderStats;
  dispose(): void;
}

/**
 * Extracts the arena mode and ordered, deduplicated character list that a waiting online room
 * will need when the match starts (room humans + bots first; TLC also adds auto-fill classes & bosses).
 */
export function collectPreloadTargetFromRoom(
  room: Pick<LobbyRoomView, 'mode' | 'slots'>
): MatchPreloadTarget {
  const mode: SimMatchMode = room.mode ?? 'loiDai';
  const characterIds: string[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (!seen.has(id)) {
      seen.add(id);
      characterIds.push(id);
    }
  };

  for (const s of room.slots) {
    if (s.kind === 'human') add(getCharacter(s.char ?? DEFAULT_CHARACTER_ID).id);
  }
  for (const s of room.slots) {
    if (s.kind === 'bot') add(getCharacter(s.char ?? DEFAULT_CHARACTER_ID).id);
  }
  if (mode !== 'loiDai' && room.slots.some((s) => s.kind === 'empty')) {
    for (const c of listAllCharacters()) add(c.id);
  }
  if (mode === 'theLucChien') {
    add('bossTo');
    add('bossNho');
  }

  return { mode, characterIds };
}

/**
 * Default loader wiring `createMatchPreloader` to the shared render/audio caches without
 * spawning any new WebGL context.
 */
export function createDefaultMatchPreloadLoader(sceneHandle?: ArenaSceneHandle): MatchPreloadLoader {
  return {
    preloadDefaultAnims: () => preloadDefaultCharacterAnims(),
    preloadCharacter: (characterId: string) => preloadCharacterAssets(characterId),
    preloadTexture: (key: TextureKey) => {
      if (!hasSurfaceTextures(key)) getSurfaceTextures(key);
    },
    preloadArena: (mode: SimMatchMode) => {
      sceneHandle?.preloadArenaMode?.(mode);
    },
    preloadTamLo: () => preloadTamLoModels(),
    preloadAudio: () => getSharedAudioEngine().preload().catch(() => undefined),
  };
}

function defaultScheduleIdle(cb: () => void): () => void {
  const g = globalThis as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout?: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof g.requestIdleCallback === 'function' && typeof g.cancelIdleCallback === 'function') {
    const id = g.requestIdleCallback(cb, { timeout: 120 });
    return () => g.cancelIdleCallback!(id);
  }
  const timer = setTimeout(cb, 16);
  return () => clearTimeout(timer);
}

/**
 * Background preloader for waiting rooms: breaks work into small idle/timeout slices,
 * skips already-cached assets so nothing is loaded twice, and silently ignores failures.
 */
export function createMatchPreloader(opts: MatchPreloaderOptions = {}): MatchPreloaderHandle {
  const usingDefaultLoader = !opts.loader;
  const loader = opts.loader ?? createDefaultMatchPreloadLoader(opts.sceneHandle);
  const textureKeys = opts.textureKeys ?? ARENA_TEXTURE_KEYS;
  const scheduleIdle = opts.scheduleIdle ?? defaultScheduleIdle;

  let disposed = false;
  let paused = true;
  let running = false;
  let cancelIdle: (() => void) | null = null;

  let seenAnims = false;
  let seenAudio = false;
  const seenChars = new Set<string>();
  const seenArenas = new Set<SimMatchMode>();
  const seenTextures = new Set<TextureKey>();

  const loadedChars = new Set<string>();
  const loadedArenas = new Set<SimMatchMode>();
  const loadedTextures = new Set<TextureKey>();

  const queue: Array<() => Promise<void>> = [];
  const waiters: Array<() => void> = [];

  const flushWaiters = (): void => {
    while (waiters.length > 0) waiters.shift()!();
  };

  const runOne = async (): Promise<void> => {
    if (disposed || paused) {
      running = false;
      if (disposed || queue.length === 0) flushWaiters();
      return;
    }
    const task = queue.shift();
    if (task) {
      try {
        await task();
      } catch {
        // Ignore preload errors: loadAndWarmup will fall back or retry if needed.
      }
    }
    running = false;
    if (disposed || paused || queue.length === 0) {
      if (disposed || queue.length === 0 || paused) flushWaiters();
      return;
    }
    pumpNext();
  };

  const pumpNext = (): void => {
    if (disposed || paused || running || cancelIdle !== null) return;
    if (queue.length === 0) {
      flushWaiters();
      return;
    }
    let fired = false;
    const cancel = scheduleIdle(() => {
      fired = true;
      cancelIdle = null;
      running = true;
      void runOne();
    });
    if (!fired) {
      cancelIdle = cancel;
    }
  };

  return {
    schedule(target: MatchPreloadTarget): void {
      if (disposed) return;
      paused = false;

      if (!seenAnims) {
        seenAnims = true;
        queue.push(() => loader.preloadDefaultAnims());
      }

      // Prioritize the first two room characters, then static map & textures, then any remaining TLC roster.
      const unseenChars: string[] = [];
      for (const cid of target.characterIds) {
        if (!seenChars.has(cid)) {
          seenChars.add(cid);
          unseenChars.push(cid);
        }
      }
      const priorityCount = Math.min(2, unseenChars.length);
      for (let i = 0; i < priorityCount; i += 1) {
        const cid = unseenChars[i]!;
        queue.push(async () => {
          await loader.preloadCharacter(cid);
          loadedChars.add(cid);
        });
      }

      if (!seenArenas.has(target.mode)) {
        seenArenas.add(target.mode);
        const mode = target.mode;
        queue.push(async () => {
          loader.preloadArena(mode);
          loadedArenas.add(mode);
        });
        if (mode === 'tamLo' && loader.preloadTamLo) {
          const preloadTamLo = loader.preloadTamLo;
          queue.push(() => preloadTamLo());
        }
      }

      for (const key of textureKeys) {
        if (seenTextures.has(key)) continue;
        seenTextures.add(key);
        if (usingDefaultLoader && hasSurfaceTextures(key)) {
          loadedTextures.add(key);
          continue;
        }
        queue.push(async () => {
          loader.preloadTexture(key);
          loadedTextures.add(key);
        });
      }

      for (let i = priorityCount; i < unseenChars.length; i += 1) {
        const cid = unseenChars[i]!;
        queue.push(async () => {
          await loader.preloadCharacter(cid);
          loadedChars.add(cid);
        });
      }

      if (!seenAudio && loader.preloadAudio) {
        seenAudio = true;
        queue.push(() => loader.preloadAudio!());
      }

      pumpNext();
    },
    pause(): void {
      paused = true;
      if (cancelIdle) {
        cancelIdle();
        cancelIdle = null;
      }
      if (!running) flushWaiters();
    },
    whenIdle(): Promise<void> {
      if (disposed || (!running && (paused || queue.length === 0))) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    },
    getStats(): MatchPreloaderStats {
      return {
        loadedCharacters: [...loadedChars],
        loadedArenas: [...loadedArenas],
        loadedTextures: [...loadedTextures],
        pending: queue.length + (running ? 1 : 0) + (cancelIdle ? 1 : 0),
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      paused = true;
      queue.length = 0;
      if (cancelIdle) {
        cancelIdle();
        cancelIdle = null;
      }
      flushWaiters();
    },
  };
}

function isLoadTimingLogEnabled(isDebugOption: boolean): boolean {
  if (isDebugOption) return true;
  const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env;
  if (env?.DEV && env.MODE !== 'test') return true;
  if (typeof location !== 'undefined') {
    const raw = new URLSearchParams(location.search).get('debug');
    if (raw !== null && raw !== '0' && raw !== 'false') return true;
  }
  return false;
}

/**
 * Encapsulates a single playable arena match lifecycle on a shared `ArenaSceneHandle`,
 * including async model load + shader/VFX warmup, countdown glide-in, fixed-step sim,
 * pause/resume without fast-forward, HUD/debug HUD, free death camera, inter-round summary, and leak-free disposal across rematches.
 */
export function createMatchSession(opts: MatchSessionOptions): MatchSessionHandle {
  // Offline game speed (time dilation): ?speed=0.5..1 overrides DEFAULT_GAME_SPEED; online the server's MATCH_START value is used.
  if (!opts.online) {
    const sp = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('speed')) : NaN;
    setGameSpeed(Number.isFinite(sp) && sp > 0 ? sp : DEFAULT_GAME_SPEED);
  }
  const {
    sceneHandle,
    container,
    config,
    countdownTicks,
    isDebug,
    scriptMode,
    settingsStore,
    uiAudio,
    online,
  } = opts;

  /** 99: bots play every fighter; the camera is free or follows `watchedId`. */
  const spectate = !online && config.spectate === true;
  let watchedId: number | null = null;
  const localPlayerId = online ? online.localFighterId : 0;
  /** Whose eyes the picture is drawn for: a spectator is nobody. */
  const viewerId = spectate ? SPECTATOR_VIEWER_ID : localPlayerId;
  const rawMode: SimMatchMode = online
    ? online.config.mode
    : config.mode === 'theLucChien'
      ? 'theLucChien'
      : config.mode === 'tamLo'
        ? 'tamLo'
        : 'loiDai';
  const isTlcMode = rawMode === 'theLucChien';
  const isTamLoMode = rawMode === 'tamLo';
  const isLargeFactionMode = isTlcMode || isTamLoMode;
  const isTeamMode = online ? online.fighters.length > 2 || isLargeFactionMode : config.mode === 'team' || isLargeFactionMode;
  const localMeta = online?.fighters.find((f) => f.id === localPlayerId);
  const localTeamId: TeamId = localMeta?.teamId ?? (isLargeFactionMode && !spectate ? config.playerTeam : 0);

  const arenaT0 = performance.now();
  sceneHandle.setArenaMode(isTamLoMode ? 'tamLo' : isTlcMode ? 'theLucChien' : 'loiDai');
  const arenaModeMs = performance.now() - arenaT0;

  const playerVariant: CharacterVariant =
    online || isLargeFactionMode
      ? localTeamId === 0
        ? 'azure'
        : 'crimson'
      : isTeamMode || spectate
        ? 'azure'
        : config.playerVariant;
  const opponentVariant: CharacterVariant =
    online || isLargeFactionMode
      ? localTeamId === 0
        ? 'crimson'
        : 'azure'
      : isTeamMode
        ? 'crimson'
        : getOpponentVariant(playerVariant);
  const opponentKind: OpponentKind = isTeamMode || spectate ? 'ai' : config.opponentKind;
  const dummyMode: OpponentPolicyMode = config.opponentPotions ? 'dummy-pot' : 'dummy';

  const charLabel = (id: string | undefined): string =>
    t(getCharacter(isCharacterSelectable(id ?? '') ? id : DEFAULT_CHARACTER_ID).nameKey);
  const withDifficulty = (name: string): string =>
    `${name} (${t(
      config.aiDifficulty === 'easy' ? 'select.diffEasy' : config.aiDifficulty === 'hard' ? 'select.diffHard' : 'select.diffNormal'
    )})`;
  const playerDisplayName =
    localMeta?.name ?? (spectate ? withDifficulty(charLabel(config.playerCharacter)) : charLabel(config.playerCharacter));
  const opponentDisplayName = online
    ? (online.fighters.find((f) => f.teamId !== localTeamId)?.name ?? t('nametag.opponent'))
    : opponentKind === 'dummy'
      ? formatOpponentDisplayName(opponentVariant, opponentKind, config.aiDifficulty)
      : withDifficulty(charLabel(config.opponentCharacter));

  const participants: MatchParticipantSpec[] = online
    ? online.fighters.map((f) => ({
        init: {
          id: f.id,
          teamId: f.teamId,
          name: f.name,
          characterId: f.characterId,
          ...(f.subSkills ? { subSkills: f.subSkills } : {}),
          ...(f.tier !== undefined ? { tier: f.tier } : {}),
          ...(f.x !== undefined ? { x: f.x } : {}),
          ...(f.z !== undefined ? { z: f.z } : {}),
          ...(f.facing !== undefined ? { facing: f.facing } : {}),
        },
        variant: f.teamId === 0 ? 'azure' : 'crimson',
        aiDifficulty: null,
      }))
    : buildMatchParticipants(
        config,
        playerDisplayName,
        opponentDisplayName,
        playerVariant,
        opponentVariant
      );

  // Dev-only: `?forceProc=nguTinh,baoKich` forces procs on every Phong Lôi cast; ignored online.
  const searchParams = new URLSearchParams(globalThis.location?.search ?? '');
  const forceProcParam = online ? null : searchParams.get('forceProc');
  setForcedProcs(forceProcParam ? forceProcParam.split(',').filter(Boolean) : null);

  let offlineWorld: World | null = null;
  if (!online) {
    if (isTamLoMode) {
      const tamLoRoster: TlcRosterSlot[] = participants.map((p, idx) => ({
        id: p.init.id ?? idx,
        teamId: p.init.teamId ?? 0,
        name: p.init.name ?? playerDisplayName,
        characterId: p.init.characterId ?? DEFAULT_CHARACTER_ID,
        tier: p.init.tier ?? 'normal',
        isHuman: p.aiDifficulty === null,
        ...(p.init.subSkills ? { subSkills: p.init.subSkills } : {}),
        spawn: {
          x: p.init.x ?? 0,
          z: p.init.z ?? 0,
          facing: p.init.facing ?? 0,
        },
      }));
      offlineWorld = createTamLoWorld({
        seed: config.seed,
        roster: tamLoRoster,
        config: {
          ...(opts.countdownTicks !== undefined ? { countdownTicks: opts.countdownTicks } : {}),
          ...(getBalanceSetting() === 'v2' ? { balance: 'v2' as const } : {}),
        },
      });
    } else if (isTlcMode) {
      const waitTicksRaw = searchParams.get('tlcWaitTicks');
      const matchTicksRaw = searchParams.get('tlcMatchTicks');
      const waitTicksParam =
        waitTicksRaw !== null && waitTicksRaw.trim() !== '' ? Number(waitTicksRaw) : NaN;
      const matchTicksParam =
        matchTicksRaw !== null && matchTicksRaw.trim() !== '' ? Number(matchTicksRaw) : NaN;
      const hasWaitOverride = Number.isFinite(waitTicksParam) && waitTicksParam >= 0;
      const hasMatchOverride = Number.isFinite(matchTicksParam) && matchTicksParam > 0;
      const tlcRoster: TlcRosterSlot[] = participants.map((p, idx) => ({
        id: p.init.id ?? idx,
        teamId: p.init.teamId ?? 0,
        name: p.init.name ?? playerDisplayName,
        characterId: p.init.characterId ?? DEFAULT_CHARACTER_ID,
        tier: p.init.tier ?? 'normal',
        isHuman: p.aiDifficulty === null,
        ...(p.init.subSkills ? { subSkills: p.init.subSkills } : {}),
        spawn: {
          x: p.init.x ?? 0,
          z: p.init.z ?? 0,
          facing: p.init.facing ?? 0,
        },
      }));
      offlineWorld = createTheLucChienWorld({
        seed: config.seed,
        roster: tlcRoster,
        config: {
          ...(hasWaitOverride ? { tlcWaitTicks: Math.round(waitTicksParam) } : {}),
          ...(hasMatchOverride ? { tlcMatchTicks: Math.round(matchTicksParam) } : {}),
          // 16r: offline balance set from Settings (v1 unless the player picked "Mới")
          ...(getBalanceSetting() === 'v2' ? { balance: 'v2' as const } : {}),
        },
      });
    } else {
      offlineWorld = createWorld({
        seed: config.seed,
        config: {
          rounds: config.rounds,
          // Pre-round phase is the 5s warm-up (replaces the old 3s countdown).
          countdownTicks: 0,
          warmupTicks: countdownTicks > 0 ? WARMUP_TICKS : 0,
          ...(getBalanceSetting() === 'v2' ? { balance: 'v2' as const } : {}),
        },
        fighters: participants.map((p) => p.init) as [FighterInit, FighterInit, ...FighterInit[]],
      });
    }
  }

  const onlineFallbackWorld: World | null = online
    ? (online.client.predictedWorld ??
      createWorld({
        seed: online.seed,
        config: online.config,
        fighters: participants.map((p) => p.init) as [FighterInit, FighterInit, ...FighterInit[]],
      }))
    : null;

  const getWorld = (): World =>
    online ? (online.client.predictedWorld ?? onlineFallbackWorld!) : offlineWorld!;
  const getConfirmedWorld = (): World =>
    online ? (online.client.confirmedWorld ?? getWorld()) : offlineWorld!;

  const fullSightView = spectate ? createFullSightView(offlineWorld!) : null;
  /** The world as the viewer may see it (drawing and HUD only, never the sim or the bots). */
  const seenBy = (w: World): World => fullSightView ?? w;

  const initWorld = getWorld();
  /** 16j: gate swing + fade follow match time (same result after rollback, snapshots, late join). */
  const syncTlcGateVisual = (w: World): void => {
    const sinceOpenTicks = !isGateOpen(w)
      ? null
      : w.phase === 'fighting'
        ? Math.max(0, w.config.tlcMatchTicks - w.phaseTicksLeft)
        : Number.MAX_SAFE_INTEGER;
    sceneHandle.setTlcGateElapsed(
      sinceOpenTicks === null ? null : sinceOpenTicks / (SIM_TICK_RATE * Math.max(0.01, getGameSpeed())),
    );
  };
  let lastVisualGateOpen = isTlcMode ? isGateOpen(initWorld) : true;
  if (isTlcMode) {
    syncTlcGateVisual(initWorld);
  }
  const initLocalFighter =
    initWorld.fighters.find((f) => f.id === localPlayerId) ?? initWorld.fighters[0];

  const fighterTeams = new Map<number, TeamId>();
  for (const f of initWorld.fighters) {
    fighterTeams.set(f.id, f.teamId);
  }

  const aiControllers: Array<{ id: number; ctrl: AiController }> = [];
  if (!online) {
    for (const p of participants) {
      if (p.aiDifficulty !== null && p.init.id !== undefined) {
        aiControllers.push({
          id: p.init.id,
          ctrl: createAiController(p.aiDifficulty, config.seed + p.init.id * 977, p.init.id),
        });
      }
    }
  }

  const situation = online ? null : createSituationRecorder(aiControllers);
  const markers = createArenaMarkers(sceneHandle.scene);
  const overlaySize = new THREE.Vector2();
  const combatOverlay = createCombatOverlay(container, viewerId, {
    nametagPoolSize: Math.max(10, initWorld.fighters.length + initWorld.bosses.length),
    popupPoolSize: initWorld.fighters.length > 10 ? 72 : 40,
  });
  const statsOverlay = createStatsOverlay(container);
  const perfProbe = createPerfProbe(container, sceneHandle, config.mode ?? 'loiDai');

  let debugHud: MatchDebugHudHandle | null = null;
  let matchHud: MatchHudHandle | null = null;
  let countdownOverlay: CountdownOverlayHandle | null = null;
  let roundSummaryScreen: RoundSummaryScreenHandle | null = null;
  let hudMounted = false;

  const initialYaw =
    opts.initialYaw ??
    (isTamLoMode
      ? localTeamId === 0
        ? -Math.PI / 2
        : Math.PI / 2
      : isTlcMode
        ? localTeamId === 0
          ? -Math.PI / 2
          : Math.PI / 2
        : 0);
  const initialPitchDeg =
    opts.initialPitchDeg ??
    (isTamLoMode
      ? TAM_LO_CAMERA_LIMITS.defaultPitchDeg
      : isLargeFactionMode
        ? 36
        : CAMERA_LIMITS.defaultPitchDeg);
  const initialDistance =
    opts.initialDistance ??
    (isTamLoMode
      ? TAM_LO_CAMERA_LIMITS.defaultDistance
      : isLargeFactionMode
        ? 13.5
        : isTeamMode && participants.length >= 6
          ? 17.5
          : 14.5);

  // Warm-up: camera starts behind the local fighter, looking toward the enemy side.
  const WARMUP_PITCH_DEG = 32;
  const WARMUP_DISTANCE = 12;
  const warmupYaw = localTeamId === 0 ? -Math.PI / 2 : Math.PI / 2;
  const orbitCamera = createOrbitCamera(sceneHandle.camera, sceneHandle.domElement, {
    yaw: !spectate && initWorld.config.warmupTicks > 0 ? warmupYaw : initialYaw,
    pitchDeg: isTamLoMode
      ? initialPitchDeg
      : !spectate && initWorld.config.warmupTicks > 0
        ? WARMUP_PITCH_DEG
        : initWorld.config.countdownTicks > 0
          ? 46
          : initialPitchDeg,
    distance: isTamLoMode
      ? initialDistance
      : !spectate && initWorld.config.warmupTicks > 0
        ? WARMUP_DISTANCE
        : initWorld.config.countdownTicks > 0
          ? 20.5
          : initialDistance,
    target: spectate
      ? { x: 0, y: CAMERA_LIMITS.lowTargetY, z: 0 }
      : { x: initLocalFighter.x, y: CAMERA_LIMITS.lowTargetY, z: initLocalFighter.z },
    minPitchDeg: isTamLoMode ? TAM_LO_CAMERA_LIMITS.minPitchDeg : CAMERA_LIMITS.minPitchDeg,
    maxPitchDeg: isTamLoMode ? TAM_LO_CAMERA_LIMITS.maxPitchDeg : CAMERA_LIMITS.maxPitchDeg,
    minDistance: isTamLoMode ? TAM_LO_CAMERA_LIMITS.minDistance : CAMERA_LIMITS.minDistance,
    maxDistance: isTamLoMode
      ? TAM_LO_CAMERA_LIMITS.maxDistance
      : isLargeFactionMode
        ? 56
        : CAMERA_LIMITS.maxDistance,
    dragThresholdPx: RIGHT_CLICK_MAX_MOVE_PX,
    colliders: isTamLoMode ? [] : isTlcMode ? TLC_CAMERA_COLLIDERS : ARENA_CAMERA_COLLIDERS,
    freeMoveSpeed: isTamLoMode ? 26 : isTlcMode ? 20 : CAMERA_LIMITS.freeMoveSpeed,
    freeBounds: isTamLoMode
      ? { minX: -79, maxX: 79, minZ: -79, maxZ: 79 }
      : isTlcMode
        ? { minX: -58, maxX: 58, minZ: -23, maxZ: 23 }
        : CAMERA_LIMITS.freeBounds,
    ...(isTamLoMode ? { clampCameraPos: { minX: -110, maxX: 110, minZ: -110, maxZ: 110 } } : {}),
  });

  const scriptRunner = scriptMode ? createScriptRunner(scriptMode) : null;
  const inputLocked = scriptRunner !== null || spectate;
  const counters = createInitialCounters();
  const counterSnaps = new Map<number, SimEventCounters>();
  const statsTracker = createMatchStatsTracker(fighterTeams);
  const roundStatsTracker = createRoundStatsTracker();
  roundStatsTracker.initFromWorld(initWorld);
  const roundStatsSnaps = new Map<number, RoundStatsSnapshot>();
  const recentEvents: SimEvent[] = [];
  const cueFilter = online ? createOnlineCueFilter(isTamLoMode) : null;

  const prevPoses: FighterPoseSample[] = initWorld.fighters.map((f) => ({
    x: f.x,
    z: f.z,
    facing: f.facing,
  }));
  const currPoses: FighterPoseSample[] = prevPoses.map((p) => ({ ...p }));
  const bossPrevPoses: FighterPoseSample[] = initWorld.bosses.map((b) => ({
    x: b.x,
    z: b.z,
    facing: b.facing,
  }));
  const bossCurrPoses: FighterPoseSample[] = bossPrevPoses.map((p) => ({ ...p }));

  let models: CharacterModelHandle[] = [];
  let controllers: CharacterAnimController[] = [];
  let bossModels: CharacterModelHandle[] = [];
  let bossControllers: CharacterAnimController[] = [];
  let vfx: VfxSystemHandle | null = null;
  let tamLoEntities: TamLoEntitiesHandle | null = null;
  let wardAimHintEl: HTMLDivElement | null = null;
  /** 28 Tam Lộ minimap: camera look-at while panning / dead (render only) and the move destination "+". */
  let minimapLook: { x: number; z: number } | null = null;
  let minimapDest: { x: number; z: number; sinceMs: number } | null = null;
  let presenter: ReturnType<typeof createMatchPresenter> | null = null;
  let portraitUrls: readonly [string | null, string | null] = [null, null];
  let fighterPortraitUrls: ReadonlyMap<number, string | null> = new Map();
  /** 18c: minion / structure portraits rendered from their own models (Tam Lộ only). */
  let objectPortraitUrls: ReadonlyMap<string, string> = new Map();

  let modelsReady = false;
  let paused = false;
  let disposed = false;
  let matchCompletedNotified = false;
  let matchEndWaitTimer = -1;
  let fightBannerTimer = 0;
  let lastCountdownKey = '';
  let prevPhase: MatchPhase = initWorld.phase;
  let lastCamRound = initWorld.round;
  let lastCamPhase: MatchPhase = initWorld.phase;
  let lastReconcileRound = initWorld.round;

  const getRoundResetPose = (w: World): MatchCameraResetPose => {
    if (w.config.warmupTicks > 0) {
      return { yaw: warmupYaw, pitchDeg: WARMUP_PITCH_DEG, distance: WARMUP_DISTANCE };
    }
    if (w.config.countdownTicks > 0 && !isTamLoMode) {
      return { yaw: initialYaw, pitchDeg: 46, distance: 20.5 };
    }
    return { yaw: initialYaw, pitchDeg: initialPitchDeg, distance: initialDistance };
  };

  const getFighterPos = (id: number): { x: number; z: number; topY: number } => {
    if (presenter) {
      const p = presenter.getVisualPos(id);
      return { x: p.x, z: p.z, topY: presenter.getHeadTopY(id) };
    }
    const w = getWorld();
    const f = findAnyCombatTarget(w, id) ?? findCombatTarget(w, id);
    return f ? { x: f.x, z: f.z, topY: 1.80 } : { x: 0, z: 0, topY: 1.80 };
  };

  const getFighterPickBounds = (id: number): FighterPickBounds => {
    if (presenter) {
      return presenter.getFighterPickBounds(id);
    }
    const w = getWorld();
    const f = findAnyCombatTarget(w, id) ?? findCombatTarget(w, id);
    const x = f ? f.x : 0;
    const z = f ? f.z : 0;
    return {
      x,
      z,
      yOffset: 0,
      minX: x - DEFAULT_PICK_HALF_EXTENT_XZ,
      maxX: x + DEFAULT_PICK_HALF_EXTENT_XZ,
      minY: 0,
      maxY: DEFAULT_PICK_HEIGHT_M,
      minZ: z - DEFAULT_PICK_HALF_EXTENT_XZ,
      maxZ: z + DEFAULT_PICK_HALF_EXTENT_XZ,
    };
  };

  const input = createMatchInput({
    domElement: sceneHandle.domElement,
    camera: sceneHandle.camera,
    playerId: localPlayerId,
    getWorld,
    getFighterRenderPos: getFighterPos,
    getFighterPickBounds,
    getOpponentNametagRects: () => combatOverlay.getOpponentNametagRects(),
    onHoverChange: (hoveredId) => {
      presenter?.setHoveredTarget(hoveredId);
    },
    onGroundMoveMarker: (x, z) => {
      markers.triggerClickMarker(x, z);
    },
    onCenterCamera: () => {
      const w = getWorld();
      const localF = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
      const p = getFighterPos(localF.id);
      orbitCamera.setTarget(p.x, CAMERA_LIMITS.lowTargetY, p.z, true);
    },
    onNotice: (msg) => {
      matchHud?.showNotice?.(msg);
    },
    disabled: inputLocked || (initWorld.phase !== 'fighting' && initWorld.phase !== 'tlcWait'),
  });

  // ---- 99: spectator camera: follow a hero, or move freely (WASD / left drag / stick, minimap) --------------------------
  let spectatorBar: SpectatorBarHandle | null = null;
  const watch = (id: number | null): void => {
    const f = id === null ? undefined : getWorld().fighters.find((item) => item.id === id);
    if (id !== null && !f) return;
    if (watchedId === id) return;
    watchedId = id;
    orbitCamera.setFreeMode(id === null);
    spectatorBar?.setWatched(f ? { name: f.name, teamId: f.teamId, portrait: fighterPortraitUrls.get(f.id) ?? null } : null);
  };
  const lookFreelyAt = (x: number, z: number): void => {
    watch(null);
    orbitCamera.setTarget(x, CAMERA_LIMITS.lowTargetY, z, true);
  };
  /** Follow the hero drawn nearest to a click / tap, when one is close enough. */
  const watchFighterAt = (clientX: number, clientY: number, maxPx: number): void => {
    const rect = sceneHandle.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    let best: number | null = null;
    let bestPx = maxPx;
    for (const f of getWorld().fighters) {
      if (f.state === 'dead' || f.state === 'respawnHidden') continue;
      const p = getFighterPos(f.id);
      v.set(p.x, (isTamLoMode ? tamLoGroundHeight(p.x, p.z) : 0) + 0.95, p.z).project(sceneHandle.camera);
      if (v.z > 1) continue;
      const d = Math.hypot(
        rect.left + ((v.x + 1) / 2) * rect.width - clientX,
        rect.top + ((1 - v.y) / 2) * rect.height - clientY
      );
      if (d < bestPx) {
        bestPx = d;
        best = f.id;
      }
    }
    if (best !== null) watch(best);
  };
  const spectateAbort = new AbortController();
  if (spectate) {
    orbitCamera.setFreeMode(true);
    const on = { signal: spectateAbort.signal } as const;
    let drag: { id: number; x0: number; y0: number; x: number; y: number; moved: boolean } | null = null;
    sceneHandle.domElement.addEventListener(
      'pointerdown',
      (e) => {
        // Fingers go through the touch controls.
        if (e.button !== 0 || e.pointerType === 'touch' || paused) return;
        drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
      },
      on
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= RIGHT_CLICK_MAX_MOVE_PX) return;
        drag.moved = true;
        watch(null);
        orbitCamera.panBy(e.clientX - drag.x, e.clientY - drag.y);
        drag.x = e.clientX;
        drag.y = e.clientY;
      },
      on
    );
    window.addEventListener(
      'pointerup',
      (e) => {
        if (!drag || e.pointerId !== drag.id || e.button !== 0) return;
        if (!drag.moved) watchFighterAt(e.clientX, e.clientY, 44);
        drag = null;
      },
      on
    );
    window.addEventListener('pointercancel', () => (drag = null), on);
    // Capture phase: the free camera must already be on when its own key handler gets the same key press.
    window.addEventListener(
      'keydown',
      (e) => {
        if (paused || e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) watch(null);
        else if (e.repeat) return;
        else if (e.code === 'KeyQ') watch(cycleWatchedFighter(getWorld().fighters, watchedId, -1));
        else if (e.code === 'KeyE') watch(cycleWatchedFighter(getWorld().fighters, watchedId, 1));
      },
      { capture: true, signal: spectateAbort.signal }
    );
  }

  const accumulator = createFixedStepAccumulator(FIXED_DT, MAX_STEPS_PER_FRAME);
  let hudFrame = 0;
  let hudPendingDt = 0;

  const onVisibilityChange = (): void => {
    if (!document.hidden) {
      accumulator.reset();
    }
  };
  let touchControls: TouchControlsHandle | null = null;
  let endHeavyLoad: () => void = () => undefined;
  let heavyLoadTimer = 0;
  document.addEventListener('visibilitychange', onVisibilityChange);

  let cachedSnapshotTick = -1;
  let cachedSnapshotWorldRef: World | null = null;
  let cachedSnapshotJson = snapshot(initWorld);
  let cachedSnapshotObj: ReturnType<typeof JSON.parse> = JSON.parse(cachedSnapshotJson);

  const getCachedSnapshot = (): { json: string; obj: ReturnType<typeof JSON.parse> } => {
    const w = getWorld();
    if (cachedSnapshotTick !== w.tick || cachedSnapshotWorldRef !== w) {
      cachedSnapshotTick = w.tick;
      cachedSnapshotWorldRef = w;
      cachedSnapshotJson = snapshot(w);
      cachedSnapshotObj = JSON.parse(cachedSnapshotJson);
    }
    return { json: cachedSnapshotJson, obj: cachedSnapshotObj };
  };

  const simDebugState: GameSimDebugState = Object.freeze({
    get tick() {
      return getWorld().tick;
    },
    get round() {
      return getWorld().round;
    },
    get phase() {
      return getWorld().phase;
    },
    get scores(): readonly [number, number] {
      const w = getWorld();
      return [w.scores[0], w.scores[1]];
    },
    get winner() {
      return getWorld().winner;
    },
    get localFighterId() {
      return localPlayerId;
    },
    /** Client-pixel position of a fighter's chest (for automated click tests). */
    projectFighter(id: number): { x: number; y: number } | null {
      const f = getWorld().fighters.find((ff) => ff.id === id);
      if (!f) return null;
      const v = new THREE.Vector3(f.x, 0.9, f.z).project(sceneHandle.camera);
      const r = sceneHandle.domElement.getBoundingClientRect();
      return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
    },
    get script() {
      return scriptMode;
    },
    get scriptDone() {
      return scriptRunner?.done ?? false;
    },
    get scriptTicks() {
      return scriptRunner?.elapsedTicks ?? 0;
    },
    get opponentKind() {
      return opponentKind;
    },
    get aiDifficulty() {
      return config.aiDifficulty;
    },
    get hit() {
      return counters.hit;
    },
    get kep() {
      return counters.kep;
    },
    get kepRelease() {
      return counters.kepRelease;
    },
    get kepLost() {
      return counters.kepLost;
    },
    get cancel() {
      return counters.cancel;
    },
    get whiff() {
      return counters.whiff;
    },
    get kepWindow() {
      return presenter ? presenter.isKepWindowActive(localPlayerId) : false;
    },
    get totalDamage() {
      return counters.damageDealt[localTeamId];
    },
    get counts() {
      return {
        hit: counters.hit,
        kep: counters.kep,
        kepRelease: counters.kepRelease,
        kepLost: counters.kepLost,
        cancel: counters.cancel,
        whiff: counters.whiff,
        commit: counters.commit,
        castStart: counters.castStart,
        potion: counters.potion,
        death: counters.death,
        damageDealt: [counters.damageDealt[0], counters.damageDealt[1]] as const,
      };
    },
    get recentEvents() {
      return recentEvents.slice(-5);
    },
    get anims(): readonly [CharacterAnimName, CharacterAnimName] {
      const w = getWorld();
      const id0 = w.fighters[0].id;
      const id1 = w.fighters[1].id;
      return presenter
        ? [presenter.getCurrentAnim(id0), presenter.getCurrentAnim(id1)]
        : ['idle', 'idle'];
    },
    get snapshot() {
      return getCachedSnapshot().obj;
    },
    get snapshotJson() {
      return getCachedSnapshot().json;
    },
  });

  const ensureHudMounted = (): void => {
    if (hudMounted || disposed) return;
    hudMounted = true;
    const w = getWorld();
    if (isDebug && searchParams.get('hud') !== 'match') {
      const p1DebugLabel = online
        ? w.fighters[0].name
        : t(playerVariant === 'azure' ? 'hud.fighterAzure' : 'hud.fighterCrimson');
      const p2DebugLabel = online ? w.fighters[1].name : opponentDisplayName;
      debugHud = createMatchDebugHud(container, true, p1DebugLabel, p2DebugLabel);
      debugHud.setLoading(!modelsReady);
    } else {
      matchHud = createMatchHud({
        playerVariant,
        opponentVariant,
        // 99: the cards and the skill bar show whoever is being followed (1v1 keeps both fighters on screen).
        get localPlayerId() {
          return spectate && isTeamMode ? (watchedId ?? 0) : localPlayerId;
        },
        spectate,
        playerName: playerDisplayName,
        opponentKind,
        aiDifficulty: config.aiDifficulty,
        opponentName: opponentDisplayName,
        mode: isTamLoMode ? 'tamLo' : isTlcMode ? 'theLucChien' : isTeamMode ? 'team' : config.mode,
        teamSize: config.teamSize,
        showControlsHint: spectate ? false : opts.showControlsHint,
        onMinimapMove: (x, z) => {
          if (spectate) {
            lookFreelyAt(x, z);
            return;
          }
          input.issueMoveCommand(x, z);
          // 28: "+" on the minimap and the ground until arrival / another order (<= 6s)
          minimapDest = { x, z, sinceMs: performance.now() };
        },
        onMinimapCamera: (p) => {
          if (spectate) {
            if (p) lookFreelyAt(p.x, p.z);
            return;
          }
          // 68/79: In free camera mode (dead, matchEnd, or Dịch Chuyển aim), left-click minimap pans the free camera.
          if (orbitCamera.isFreeMode()) {
            minimapLook = null;
            if (p) orbitCamera.setTarget(p.x, CAMERA_LIMITS.lowTargetY, p.z, true);
          } else {
            minimapLook = p ? { x: p.x, z: p.z } : null;
          }
        },
        getMinimapMoveDest: () => minimapDest,
        onCommand: (cmd) => {
          if (!spectate) input.pushCommand(cmd);
        },
        onWardAim: () => {
          input.toggleWardAim();
        },
        onSubSkill: (slot) => {
          input.runAction({ subSkillSlot: slot });
        },
        onAimSkill: (skillId) => {
          if (getSkill(skillId, 'tamLo')?.heroOnly) {
            input.runAction({ skillId });
          } else {
            input.toggleArrowAim(skillId);
          }
        },
        isArrowAiming: () => input.isArrowAiming(),
        getArrowAim: () => {
          const a = input.getArrowAim();
          return a ? { dx: a.dx, dz: a.dz } : null;
        },
        onArrowAimMove: (x, z) => {
          input.updateArrowAimWorld(x, z);
        },
        onArrowAimConfirm: (x, z) => {
          input.confirmArrowAimAt(x, z);
        },
      });
      matchHud.mount(container);
      touchControls = createTouchControls({
        localPlayerId,
        tamLo: isTamLoMode,
        canPause: !online,
        spectate,
        hasScoreboard: isLargeFactionMode,
        canvas: sceneHandle.domElement,
        onAction: (a) => input.runAction(a),
        onStick: (v) => {
          if (spectate) {
            if (v) watch(null);
            orbitCamera.setFreeStick(v);
            return;
          }
          if (v) minimapDest = null;
          input.setStick(v);
        },
        onTap: (x, y) => (spectate ? watchFighterAt(x, y, 64) : input.tapAt(x, y)),
        onCameraDrag: (dx, dy) => orbitCamera.dragBy(dx, dy),
        onCameraZoom: (f) => orbitCamera.zoomBy(f),
        onWardAim: (v) => input.aimWardBy(v),
        onWardRelease: (plant) => input.releaseWard(plant),
        onArrowAim: (skillId, v) => input.aimArrowBy(skillId, v),
        onArrowRelease: (fire) => input.releaseArrow(fire),
        isArrowAiming: () => input.isArrowAiming(),
        isArrowReady: (skillId) => input.isArrowReady(skillId),
      });
      if (spectate) {
        spectatorBar = createSpectatorBar(container, {
          solo: !isTeamMode,
          tamLo: isTamLoMode,
          onCycle: (dir) => watch(cycleWatchedFighter(getWorld().fighters, watchedId, dir)),
          onPick: watch,
          onFree: () => watch(null),
        });
      }
      if (isTamLoMode) {
        // 24a: Mắt canh targeting hint (shown while aiming with key J / the ward slot).
        wardAimHintEl = document.createElement('div');
        wardAimHintEl.setAttribute('data-testid', 'hud-tamlo-ward-hint');
        wardAimHintEl.textContent = t('tamLo.ward.aimHint');
        wardAimHintEl.style.cssText =
          'position:absolute;left:50%;bottom:150px;transform:translateX(-50%);padding:5px 12px;border-radius:8px;' +
          'background:rgba(14,9,6,.88);border:1.5px solid #4ade80;color:#dcfce7;font-size:13px;font-weight:700;' +
          'pointer-events:none;z-index:34;display:none;white-space:nowrap';
        container.appendChild(wardAimHintEl);
      }
      matchHud.setPortraits(portraitUrls[0], portraitUrls[1]);
      matchHud.setFighterPortraits(fighterPortraitUrls);
      matchHud.setObjectPortraits(objectPortraitUrls);

      countdownOverlay = createCountdownOverlay();
      countdownOverlay.mount(container);

      roundSummaryScreen = createRoundSummaryScreen({ localPlayerId: viewerId });
      roundSummaryScreen.mount(container);
    }
  };

  const syncCountdownDisplay = (): void => {
    if (isDebug || !countdownOverlay) return;
    const w = getWorld();

    if (w.phase === 'roundEnd' || w.phase === 'matchEnd') {
      fightBannerTimer = 0;
      countdownOverlay.setState(false, w.round, '', false);
    } else if (w.phase === 'tlcWait') {
      const sec = Math.max(1, Math.ceil(w.phaseTicksLeft / ticksPerShownSecond(w.config.mode)));
      if (sec <= 3) {
        const key = `tlc:${sec}`;
        if (lastCountdownKey !== key) {
          lastCountdownKey = key;
          uiAudio?.playCountdownStep(false);
        }
        countdownOverlay.setState(true, 0, String(sec), false);
      } else {
        countdownOverlay.setState(false, 0, '', false);
      }
    } else if (w.phase === 'warmup') {
      const sec = Math.max(1, Math.min(5, Math.ceil(w.phaseTicksLeft / ticksPerShownSecond(w.config.mode))));
      const key = `${w.round}:w${sec}`;
      if (lastCountdownKey !== key) {
        lastCountdownKey = key;
        uiAudio?.playCountdownStep(false);
      }
      countdownOverlay.setState(true, w.round, String(sec), false);
    } else if (w.phase === 'countdown') {
      const sec = Math.max(1, Math.min(3, Math.ceil(w.phaseTicksLeft / ticksPerShownSecond(w.config.mode))));
      const key = `${w.round}:${sec}`;
      if (lastCountdownKey !== key) {
        lastCountdownKey = key;
        uiAudio?.playCountdownStep(false);
      }
      countdownOverlay.setState(true, w.round, String(sec), false);
    } else if (fightBannerTimer > 0) {
      countdownOverlay.setState(
        true,
        isTlcMode ? 0 : w.round,
        t(isTlcMode ? 'tlc.gateOpenBanner' : w.config.warmupTicks > 0 ? 'countdown.warmupGo' : 'countdown.fight'),
        true
      );
    } else {
      countdownOverlay.setState(false, w.round, '', false);
    }
  };

  const dispatchVisualCues = (
    events: readonly SimEvent[],
    w: World,
    source: 'predicted' | 'confirmed'
  ): boolean => {
    let hadRoundStart = false;
    const filtered: SimEvent[] = [];
    for (const ev of events) {
      if (cueFilter && !cueFilter.accept(ev, source)) continue;
      if (ev.type === 'roundStart') hadRoundStart = true;
      filtered.push(ev);
    }
    if (filtered.length === 0) return hadRoundStart;

    if (hadRoundStart && !spectate) {
      const wasFree = orbitCamera.isFreeMode();
      orbitCamera.setFreeMode(false);
      const localF = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
      if (w.config.warmupTicks > 0) {
        orbitCamera.setTarget(localF.x, CAMERA_LIMITS.lowTargetY, localF.z, true);
        orbitCamera.setPose(warmupYaw, WARMUP_PITCH_DEG, WARMUP_DISTANCE);
        lastCountdownKey = '';
      } else if (w.config.countdownTicks > 0 && !isTamLoMode) {
        orbitCamera.setTarget(localF.x, CAMERA_LIMITS.lowTargetY, localF.z, true);
        orbitCamera.setPose(initialYaw, 46, 20.5);
        lastCountdownKey = '';
      } else if (wasFree) {
        orbitCamera.setTarget(localF.x, CAMERA_LIMITS.lowTargetY, localF.z, true);
        orbitCamera.setPose(initialYaw, initialPitchDeg, initialDistance);
      }
    }

    const seen = seenBy(w);
    presenter?.onTickEvents(filtered, seen);
    matchHud?.onTickEvents(filtered, seen);
    const showDmg = settingsStore ? settingsStore.get().showDamageNumbers : true;
    const overlayEvents = showDmg
      ? filtered
      : filtered.filter((ev) => ev.type !== 'hit' && ev.type !== 'potion');
    combatOverlay.onTickEvents(overlayEvents, seen, getFighterPos);

    for (const ev of filtered) {
      if (ev.type === 'gateOpen') {
        fightBannerTimer = 0.85;
        uiAudio?.playCountdownStep(true);
      } else if (ev.type === 'kep' && ev.actor === localPlayerId) {
        const kepPos = getFighterPos(ev.actor);
        markers.triggerCancelRing(kepPos.x, kepPos.z);
      } else if (ev.type === 'kepRelease') {
        orbitCamera.triggerShake(0.15, 0.16);
      } else if (ev.type === 'bigArrowHit' && (ev.actor === localPlayerId || ev.targetId === localPlayerId)) {
        orbitCamera.triggerShake(0.18, 0.14);
      } else if (ev.type === 'thienLoiStrike' && (ev.actor === localPlayerId || ev.targetId === localPlayerId)) {
        orbitCamera.triggerShake(0.22, 0.22);
      } else if (ev.type === 'skySwordLand' && (ev.actor === localPlayerId || ev.targetId === localPlayerId)) {
        orbitCamera.triggerShake(0.18, 0.14);
      }
    }
    return hadRoundStart;
  };

  const syncPhaseAndInput = (w: World): void => {
    const gateOpenNow = isGateOpen(w);
    if (isTlcMode) {
      lastVisualGateOpen = gateOpenNow;
      syncTlcGateVisual(w);
    }
    if ((prevPhase === 'warmup' || prevPhase === 'tlcWait') && w.phase === 'fighting') {
      fightBannerTimer = prevPhase === 'tlcWait' ? 0.85 : 0.65;
      uiAudio?.playCountdownStep(true);
      input.setDisabled(inputLocked || paused);
    } else if (prevPhase === 'countdown' && w.phase === 'fighting') {
      fightBannerTimer = 0.65;
      uiAudio?.playCountdownStep(true);
      orbitCamera.setDesiredPose(initialYaw, initialPitchDeg, initialDistance);
      input.setDisabled(inputLocked || paused);
    } else if (w.phase === 'warmup' || w.phase === 'tlcWait') {
      input.setDisabled(inputLocked || paused);
    } else if (w.phase !== 'fighting') {
      input.setDisabled(true);
    } else {
      input.setDisabled(inputLocked || paused);
    }

    if (
      w.phase === 'matchEnd' &&
      matchEndWaitTimer < 0 &&
      opts.onMatchComplete &&
      (!online || getConfirmedWorld().phase === 'matchEnd')
    ) {
      matchEndWaitTimer = 1.65;
    }
    prevPhase = w.phase;
  };

  const onlineCallbacks: NetStepCallbacks | null = online
    ? {
        produceLocalCommands(predWorld) {
          if (scriptRunner) {
            return scriptRunner.nextCommands(predWorld, localPlayerId);
          }
          return input.pollTickCommands(predWorld.tick);
        },
        onBeforePredictedStep(predWorld) {
          for (let i = 0; i < predWorld.fighters.length; i += 1) {
            const f = predWorld.fighters[i]!;
            prevPoses[i]!.x = f.x;
            prevPoses[i]!.z = f.z;
            prevPoses[i]!.facing = f.facing;
          }
          for (let i = 0; i < predWorld.bosses.length && i < bossPrevPoses.length; i += 1) {
            const b = predWorld.bosses[i]!;
            bossPrevPoses[i]!.x = b.x;
            bossPrevPoses[i]!.z = b.z;
            bossPrevPoses[i]!.facing = b.facing;
          }
        },
        onPredictedEvents(events, predWorld) {
          if (!modelsReady) return;
          dispatchVisualCues(events, predWorld, 'predicted');
        },
        onConfirmedRollbackStart(toTick) {
          const snap = counterSnaps.get(toTick);
          if (snap) {
            copyCounters(counters, snap);
          }
          const roundSnap = roundStatsSnaps.get(toTick);
          if (roundSnap) {
            roundStatsTracker.restoreState(roundSnap);
          }
        },
        onConfirmedStep(tick, events, confWorld, isReplay) {
          counterSnaps.set(tick, cloneCounters(counters));
          roundStatsSnaps.set(tick, roundStatsTracker.cloneState());
          const cutoff = tick - 400;
          if (cutoff > 0 && counterSnaps.has(cutoff)) {
            counterSnaps.delete(cutoff);
          }
          if (cutoff > 0 && roundStatsSnaps.has(cutoff)) {
            roundStatsSnaps.delete(cutoff);
          }
          recordEvents(counters, recentEvents, events, fighterTeams);
          roundStatsTracker.record(events, confWorld);
          if (!isReplay) {
            statsTracker.record(events);
          }
          if (modelsReady) {
            dispatchVisualCues(events, confWorld, 'confirmed');
          }
        },
        onSnapshotApplied(confWorld) {
          counterSnaps.clear();
          roundStatsSnaps.clear();
          roundStatsTracker.syncAfterSnapshot(confWorld);
          lastReconcileRound = confWorld.round;
          prevPhase = confWorld.phase;
          if (isTlcMode) {
            lastVisualGateOpen = isGateOpen(confWorld);
            syncTlcGateVisual(confWorld);
          }
          for (let i = 0; i < confWorld.fighters.length; i += 1) {
            const f = confWorld.fighters[i]!;
            prevPoses[i]!.x = f.x;
            prevPoses[i]!.z = f.z;
            prevPoses[i]!.facing = f.facing;
            currPoses[i]!.x = f.x;
            currPoses[i]!.z = f.z;
            currPoses[i]!.facing = f.facing;
          }
          for (let i = 0; i < confWorld.bosses.length && i < bossCurrPoses.length; i += 1) {
            const b = confWorld.bosses[i]!;
            bossPrevPoses[i]!.x = b.x;
            bossPrevPoses[i]!.z = b.z;
            bossPrevPoses[i]!.facing = b.facing;
            bossCurrPoses[i]!.x = b.x;
            bossCurrPoses[i]!.z = b.z;
            bossCurrPoses[i]!.facing = b.facing;
          }
        },
        onReconcilePositions(beforePos, afterWorld) {
          if (afterWorld.round === lastReconcileRound && afterWorld.phase === 'fighting') {
            for (let i = 0; i < afterWorld.fighters.length; i += 1) {
              const af = afterWorld.fighters[i]!;
              const bf = beforePos[i];
              // The previous pose moves by the same correction, so drawing between two ticks goes on without a hitch.
              let shiftX = af.x - prevPoses[i]!.x;
              let shiftZ = af.z - prevPoses[i]!.z;
              if (bf && bf.id === af.id) {
                const dx = bf.x - af.x;
                const dz = bf.z - af.z;
                const dist = Math.hypot(dx, dz);
                if (dist < 5.0) {
                  shiftX = -dx;
                  shiftZ = -dz;
                }
                if (dist > ROLLBACK_SMOOTH_THRESHOLD_M && dist < 5.0) {
                  presenter?.applyPositionCorrection(af.id, dx, dz, ROLLBACK_SMOOTH_DURATION_SEC);
                }
              }
              prevPoses[i]!.x += shiftX;
              prevPoses[i]!.z += shiftZ;
              prevPoses[i]!.facing = af.facing;
              currPoses[i]!.x = af.x;
              currPoses[i]!.z = af.z;
              currPoses[i]!.facing = af.facing;
            }
          }
          lastReconcileRound = afterWorld.round;
        },
      }
    : null;

  if (online && onlineCallbacks) {
    online.client.setCallbacks(onlineCallbacks);
  }

  const stepOneTick = (): void => {
    const world = offlineWorld!;
    for (let i = 0; i < world.fighters.length; i += 1) {
      prevPoses[i]!.x = currPoses[i]!.x;
      prevPoses[i]!.z = currPoses[i]!.z;
      prevPoses[i]!.facing = currPoses[i]!.facing;
    }
    for (let i = 0; i < world.bosses.length && i < bossCurrPoses.length; i += 1) {
      bossPrevPoses[i]!.x = bossCurrPoses[i]!.x;
      bossPrevPoses[i]!.z = bossCurrPoses[i]!.z;
      bossPrevPoses[i]!.facing = bossCurrPoses[i]!.facing;
    }

    const cmds: Command[] = [];
    if (scriptRunner) {
      cmds.push(...scriptRunner.nextCommands(world, localPlayerId));
    } else {
      cmds.push(...input.pollTickCommands(world.tick));
    }
    if (aiControllers.length > 0) {
      if (!isLargeFactionMode || world.phase === 'fighting') {
        runAiBatch(world, () => {
          for (const entry of aiControllers) {
            const bf = world.fighters.find((item) => item.id === entry.id);
            if (bf && (bf.state === 'dead' || bf.state === 'respawnHidden')) {
              continue;
            }
            cmds.push(...entry.ctrl.nextCommands(world));
          }
        });
      }
    } else if (!isTeamMode) {
      cmds.push(...computeOpponentCommands(world, 1, dummyMode));
    }

    situation?.record(world, cmds);
    const events = step(world, cmds);
    for (const entry of aiControllers) {
      entry.ctrl.observeEvents?.(events);
    }
    recordEvents(counters, recentEvents, events, fighterTeams);
    roundStatsTracker.record(events, world);
    statsTracker.record(events);

    const hadRoundStart = dispatchVisualCues(events, world, 'confirmed');

    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      currPoses[i]!.x = f.x;
      currPoses[i]!.z = f.z;
      currPoses[i]!.facing = f.facing;
      if (
        hadRoundStart ||
        Math.hypot(currPoses[i]!.x - prevPoses[i]!.x, currPoses[i]!.z - prevPoses[i]!.z) > 2.5
      ) {
        prevPoses[i]!.x = currPoses[i]!.x;
        prevPoses[i]!.z = currPoses[i]!.z;
        prevPoses[i]!.facing = currPoses[i]!.facing;
      }
    }
    for (let i = 0; i < world.bosses.length && i < bossCurrPoses.length; i += 1) {
      const b = world.bosses[i]!;
      bossCurrPoses[i]!.x = b.x;
      bossCurrPoses[i]!.z = b.z;
      bossCurrPoses[i]!.facing = b.facing;
      if (
        hadRoundStart ||
        Math.hypot(bossCurrPoses[i]!.x - bossPrevPoses[i]!.x, bossCurrPoses[i]!.z - bossPrevPoses[i]!.z) > 2.5
      ) {
        bossPrevPoses[i]!.x = bossCurrPoses[i]!.x;
        bossPrevPoses[i]!.z = bossCurrPoses[i]!.z;
        bossPrevPoses[i]!.facing = bossCurrPoses[i]!.facing;
      }
    }

    syncPhaseAndInput(world);
  };

  const nextFrameYield = (): Promise<void> =>
    new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 16);
      }
    });

  if (isDebug && isTamLoMode && typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__tamLoDebug = {
      getFighters(): Array<{ id: number; team: number; x: number; z: number; hp: number; state: string; recall: number }> {
        return getWorld().fighters.map((f) => ({ id: f.id, team: f.teamId, x: Math.round(f.x), z: Math.round(f.z), hp: f.hp, state: f.state, recall: f.recallTicks }));
      },
      /** Debug: kill a fighter right now (killer = first enemy fighter) and dispatch the death events to the presenter/HUD. */
      killFighter(id: number, killerId?: number): boolean {
        const w = getWorld();
        const victim = w.fighters.find((f) => f.id === id);
        if (!victim || victim.state === 'dead') return false;
        const killer = w.fighters.find((f) => f.teamId !== victim.teamId) ?? victim;
        victim.hp = 0;
        const evs: SimEvent[] = [];
        // killerId may be a tower / minion id (kill-feed portrait checks).
        finalizeFighterDeath(w, victim, killerId ?? killer.id, evs);
        dispatchVisualCues(evs, w, 'confirmed');
        return true;
      },
      setHeroPos(x: number, z: number, snapCam = true): void {
        const w = getWorld();
        const me = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
        me.x = x;
        me.z = z;
        me.moveTarget = null;
        me.rememberedMove = null;
        me.chaseSkillId = null;
        me.targetId = null;
        me.autoAttack = false;
        me.state = 'idle';
        const pv = prevPoses[0];
        const cr = currPoses[0];
        if (pv) { pv.x = x; pv.z = z; }
        if (cr) { cr.x = x; cr.z = z; }
        recomputeTamLoVision(w);
        if (snapCam) {
          orbitCamera.setTarget(x, CAMERA_LIMITS.lowTargetY, z, true);
        }
      },
      spawnTestMinions(totalCount: number, aroundX: number, aroundZ: number, spreadAcrossLanes = false): number {
        const w = getWorld();
        if (!w.tamLo) return 0;
        const n = Math.max(1, Math.floor(totalCount));
        for (let i = 0; i < n; i += 1) {
          const teamId = (i % 2) as TeamId;
          const kind = i % 5 === 0 ? 'ranged' : 'melee';
          let mx: number;
          let mz: number;
          let lane: 'top' | 'mid' | 'bot' = 'mid';
          if (spreadAcrossLanes && i >= 24) {
            const laneIdx = i % 3;
            lane = laneIdx === 0 ? 'top' : laneIdx === 1 ? 'mid' : 'bot';
            const slot = Math.floor(i / 3);
            mx = lane === 'top' ? -66 + (slot % 4) : lane === 'bot' ? 66 - (slot % 4) : -14 + (slot % 10) * 3;
            mz = lane === 'top' ? 30 + (slot % 10) * 3 : lane === 'bot' ? -30 - (slot % 10) * 3 : -14 + (slot % 10) * 3;
          } else {
            const ring = Math.floor(i / 8);
            const ang = (i % 8) * (Math.PI / 4) + ring * 0.35;
            const rad = 2.4 + (ring % 4) * 1.45;
            mx = aroundX + Math.cos(ang) * rad;
            mz = aroundZ + Math.sin(ang) * rad;
          }
          const m = createTamLoMinion(
            w.tamLo.nextMinionId++,
            kind,
            lane,
            teamId,
            mx,
            mz,
            teamId === 0 ? Math.PI / 4 : -Math.PI * 0.75,
            w.tamLo.elapsedTicks
          );
          w.minions.push(m);
        }
        recomputeTamLoVision(w);
        return w.minions.length;
      },
      /** 29: render-side counters (minions drawn after fog + distance + frustum culling). */
      entityStats() {
        return tamLoEntities ? tamLoEntities.getStats() : null;
      },
      setPose(pitchDeg: number, distance: number, yaw?: number): OrbitCameraPose {
        orbitCamera.setPose(yaw ?? initialYaw, pitchDeg, distance);
        orbitCamera.update(0);
        return orbitCamera.getPose();
      },
      getFrustumMetrics(width = 1280, height = 720) {
        const p = orbitCamera.getTarget();
        return computeCameraGroundFrustumMetrics(
          sceneHandle.camera as THREE.PerspectiveCamera,
          p.x,
          p.z,
          width,
          height
        );
      },
      getMinionCount(): number {
        return getWorld().minions.length;
      },
      /** Debug-only: the three.js scene (captures inspect minion bones / bush meshes through it). */
      getScene(): unknown {
        return sceneHandle.scene;
      },
      getWorld(): unknown {
        return getWorld();
      },
      /** Debug: project a world point (`yAboveGround` metres over the Tam Lộ ground) to CSS pixels of the canvas. */
      worldToScreen(x: number, yAboveGround: number, z: number): { x: number; y: number } {
        const cam = sceneHandle.camera;
        cam.updateMatrixWorld();
        const v = new THREE.Vector3(x, tamLoGroundHeight(x, z) + yAboveGround, z).project(cam);
        const rect = sceneHandle.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
      },
      /** Debug (27): what a click at canvas client point (x, y) would pick, with the pick metrics. */
      pickAt(x: number, y: number): unknown {
        return input.debugPickAt(x, y);
      },
      /** Debug: queue a local-player command exactly like the HUD / keyboard does. */
      pushCommand(cmd: Command): void {
        input.pushCommand(cmd);
      },
      /** Debug: what the fighter's anim controller is playing right now. */
      getAnimDebug(id: number): unknown {
        return presenter ? presenter.getAnimDebug(id) : null;
      },
    };
  }

  return {
    get ready() {
      return modelsReady;
    },
    get simDebugState() {
      return simDebugState;
    },
    get cameraPose() {
      return orbitCamera.getPose();
    },
    async loadAndWarmup(onProgress?: (pct: number, stageKey: string) => void): Promise<void> {
      const world = getWorld();
      endHeavyLoad = markHeavyLoad();
      const logTiming = isLoadTimingLogEnabled(isDebug);
      const tLoadStart = logTiming ? performance.now() : 0;
      // Audio streams in the background; the match never waits for it (missing buffers just stay silent).
      getSharedAudioEngine().preload().catch(() => undefined);
      // 92: the heavy Vietnamese letters of the alert banner load now, or its first message shows broken accents.
      for (const weight of [700, 900]) document.fonts?.load?.(`${weight} 16px "Noto Serif"`, 'Mở cấp').catch(() => undefined);
      onProgress?.(18, 'loading.models');
      await nextFrameYield();
      if (disposed) return;

      const tModels0 = logTiming ? performance.now() : 0;
      const [loadedModels, loadedBossModels] = await Promise.all([
        Promise.all(
          participants.map((p) =>
            createCharacterModel({ characterId: p.init.characterId, variant: p.variant })
          )
        ),
        Promise.all(
          world.bosses.map((b) =>
            createCharacterModel({
              characterId: b.characterId,
              variant: b.teamId === 1 ? 'crimson' : 'azure',
            })
          )
        ),
        isTamLoMode ? preloadTamLoModels() : Promise.resolve(),
      ]);
      const modelsMs = logTiming ? performance.now() - tModels0 : 0;
      if (disposed) {
        for (const m of loadedModels) {
          m.group.removeFromParent();
          m.rig.skeleton.dispose();
          m.dispose();
        }
        for (const m of loadedBossModels) {
          m.group.removeFromParent();
          m.rig.skeleton.dispose();
          m.dispose();
        }
        return;
      }

      models = loadedModels;
      bossModels = loadedBossModels;
      onProgress?.(52, 'loading.anims');
      await nextFrameYield();
      if (disposed) return;

      const tSetup0 = logTiming ? performance.now() : 0;
      controllers = models.map((m) => createCharacterAnimController(m));
      bossControllers = bossModels.map((m) => createCharacterAnimController(m));
      vfx = createVfxSystem({ maxActors: Math.max(10, models.length + bossModels.length) });

      // Render portraits once per variant before mounting in main scene
      const portraitByKey = new Map<string, string | null>();
      const portraitOfModel = (m: CharacterModelHandle, ctrl: CharacterAnimController): string | null => {
        const key = `${m.characterId ?? ''}:${m.variant}`;
        if (!portraitByKey.has(key)) {
          portraitByKey.set(key, renderCharacterPortrait(sceneHandle.renderer, m, ctrl));
        }
        return portraitByKey.get(key) ?? null;
      };
      const portraitOf = (i: number): string | null => portraitOfModel(models[i]!, controllers[i]!);
      const localIdx = Math.max(
        0,
        participants.findIndex((p, idx) => (p.init.id ?? idx) === localPlayerId)
      );
      const opponentIdx = Math.max(
        0,
        participants.findIndex((p) => p.init.teamId !== participants[localIdx]!.init.teamId)
      );
      portraitUrls = [portraitOf(localIdx), portraitOf(opponentIdx)];
      const portraitEntries: Array<[number, string | null]> = participants.map((p, i) => [p.init.id ?? i, portraitOf(i)]);
      for (let i = 0; i < world.bosses.length && i < bossModels.length; i += 1) {
        portraitEntries.push([world.bosses[i]!.id, portraitOfModel(bossModels[i]!, bossControllers[i]!)]);
      }
      fighterPortraitUrls = new Map(portraitEntries);
      if (isTamLoMode) {
        // 18c: one-off offscreen renders on the loading screen; a slow/failed asset never blocks the match (late result is applied).
        const objectTask = generateTamLoObjectPortraits(sceneHandle.renderer)
          .then((r) => {
            objectPortraitUrls = r.portraits;
            matchHud?.setObjectPortraits(r.portraits);
            return true;
          })
          .catch(() => false);
        await Promise.race([objectTask, new Promise((res) => setTimeout(res, 5000))]);
        if (disposed) return;
      }

      for (const m of models) {
        skipWhenHidden(m.group);
        sceneHandle.scene.add(m.group);
      }
      for (const m of bossModels) {
        skipWhenHidden(m.group);
        sceneHandle.scene.add(m.group);
      }
      if (isTamLoMode) {
        tamLoEntities = createTamLoEntities(sceneHandle.scene, world, { localPlayerId: viewerId });
        await Promise.race([tamLoEntities.prewarm().catch(() => undefined), new Promise((res) => setTimeout(res, 12_000))]);
        if (disposed) return;
      }
      presenter = createMatchPresenter(models, controllers, world.fighters, {
        scene: sceneHandle.scene,
        vfx,
        audio: getSharedAudioEngine(),
        localPlayerId: viewerId,
        getCameraTarget: () => {
          const ct = orbitCamera.getTarget();
          return { x: ct.x, z: ct.z };
        },
        animLod: () => sceneHandle.getQuality() === 'low',
        bossModels,
        bossControllers,
        initialBosses: world.bosses,
        ...(tamLoEntities ? { tamLoEntities } : {}),
      });
      if (isTamLoMode && (presenter.preloadBigArrow || presenter.preloadSkySword)) {
        const preloads: Promise<unknown>[] = [];
        if (presenter.preloadBigArrow) preloads.push(presenter.preloadBigArrow().catch(() => undefined));
        if (presenter.preloadSkySword) preloads.push(presenter.preloadSkySword().catch(() => undefined));
        await Promise.race([Promise.all(preloads), new Promise((res) => setTimeout(res, 4000))]);
        if (disposed) return;
      }
      const setupMs = logTiming ? performance.now() - tSetup0 : 0;

      onProgress?.(78, 'loading.shaders');
      await nextFrameYield();
      if (disposed) return;

      const tShaders0 = logTiming ? performance.now() : 0;
      // Pre-compile all character, variant crimson, VFX, afterimage, ribbon & postprocessing shaders
      vfx.warmup([...models, ...bossModels]);
      if (isTamLoMode) {
        presenter.warmupBigArrow?.(sceneHandle.renderer, sceneHandle.scene, sceneHandle.camera);
        presenter.warmupSkySword?.(sceneHandle.renderer, sceneHandle.scene, sceneHandle.camera);
        presenter.warmupThienLoi?.(sceneHandle.renderer, sceneHandle.scene, sceneHandle.camera);
        presenter.warmupLongQuyen?.(sceneHandle.renderer, sceneHandle.scene, sceneHandle.camera);
        presenter.warmupCotTran?.(sceneHandle.renderer, sceneHandle.scene, sceneHandle.camera);
      }
      const hiddenBase = new THREE.Vector3(0, -100, 0);
      const hiddenTip = new THREE.Vector3(0, -99, 0);
      vfx.pushBladeTrailSample(0, hiddenBase, hiddenTip);
      vfx.pushBladeTrailSample(0, hiddenBase, hiddenTip);
      vfx.pushDashRibbonSample(0, hiddenBase, 0.25);
      vfx.pushDashRibbonSample(0, hiddenBase, 0.25);

      // Warm up arena markers and mount HUD under the loading overlay so fonts/portraits decode early
      markers.setTargetIndicator(true, 0, 0);
      markers.setHoverIndicator(true, 0, 0);
      markers.triggerClickMarker(0, 0);
      markers.triggerCancelRing(0, 0);
      ensureHudMounted();
      syncCountdownDisplay();
      const liveWorld = getWorld();
      const liveLocal = liveWorld.fighters.find((f) => f.id === localPlayerId) ?? liveWorld.fighters[0];
      if (isTlcMode) {
        lastVisualGateOpen = isGateOpen(liveWorld);
        syncTlcGateVisual(liveWorld);
      }
      if (matchHud) {
        matchHud.setPortraits(portraitUrls[0], portraitUrls[1]);
        matchHud.setFighterPortraits(fighterPortraitUrls);
        matchHud.setObjectPortraits(objectPortraitUrls);
        matchHud.update(seenBy(liveWorld), FIXED_DT, 0);
      }

      // Fire every one-shot effect once (cleared by resetRound below) so first in-match use never compiles shaders.
      vfx.triggerLightning(0, 0, true);
      vfx.triggerGroundCracks(0, 0);
      vfx.triggerWhirlwind(0, 0);
      vfx.triggerKepRelease(0, 0);
      vfx.triggerReleaseLastHitFlash(0, 0);
      vfx.triggerSlam66(0, 0);
      vfx.triggerLandingDust(0, 0, 4);
      vfx.triggerKepSparkles(0, 0);
      vfx.triggerKepWindowRing(0, 1, 0);
      vfx.triggerHealAura(0, 0);
      vfx.triggerDeathDissolve(0, 0);
      vfx.triggerFootstep(0, 0, 0);
      vfx.triggerHit(0, 1, 0, 1, 0, true);
      vfx.triggerHitFire(0, 1, 0, 1, 0);
      vfx.spawnDashStreak(0, 1, 0, 1, 0, 0);
      for (let i = 0; i < Math.min(models.length, 6); i += 1) vfx.spawnAfterimage(i, models[i]!, 0.3);

      if (!spectate) orbitCamera.setTarget(liveLocal.x, CAMERA_LIMITS.lowTargetY, liveLocal.z, true);
      orbitCamera.update(0);
      if (isTamLoMode && tamLoEntities) {
        tamLoEntities.sync(
          seenBy(liveWorld),
          0,
          0,
          sceneHandle.camera,
          new THREE.Vector3(liveLocal.x, CAMERA_LIMITS.lowTargetY, liveLocal.z)
        );
      }
      sceneHandle.compile(sceneHandle.camera);
      sceneHandle.update(FIXED_DT, orbitCamera.getTarget());
      await nextFrameYield();
      if (disposed) return;

      vfx.update(FIXED_DT, sceneHandle.camera);
      sceneHandle.update(FIXED_DT, orbitCamera.getTarget());
      await nextFrameYield();
      if (disposed) return;

      vfx.resetRound();
      markers.setTargetIndicator(false, 0, 0);
      markers.setHoverIndicator(false, 0, 0);
      markers.update(1.5);
      const shadersMs = logTiming ? performance.now() - tShaders0 : 0;

      onProgress?.(100, 'loading.ready');
      await nextFrameYield();
      if (disposed) return;

      modelsReady = true;
      accumulator.reset();
      // The first seconds of play still allocate (terrain art, minions): keep the mark until they are over.
      heavyLoadTimer = window.setTimeout(endHeavyLoad, 15_000);
      if (debugHud) {
        debugHud.setLoading(false);
      }
      if (logTiming) {
        const totalMs = performance.now() - tLoadStart;
        console.info(
          `[loadAndWarmup] mode=${isTamLoMode ? 'tamLo' : isTlcMode ? 'theLucChien' : config.mode} online=${Boolean(online)} fighters=${participants.length} bosses=${liveWorld.bosses.length} arena=${arenaModeMs.toFixed(1)}ms models=${modelsMs.toFixed(1)}ms setup=${setupMs.toFixed(1)}ms shaders=${shadersMs.toFixed(1)}ms total=${totalMs.toFixed(1)}ms`
        );
      }
    },
    startHud(): void {
      ensureHudMounted();
      syncCountdownDisplay();
    },
    setPaused(nextPaused: boolean): void {
      if (paused === nextPaused) return;
      paused = nextPaused;
      matchHud?.setPaused?.(paused);
      touchControls?.setPaused(paused);
      if (paused) {
        input.setDisabled(true);
        const ph = getWorld().phase;
        if (!(ph === 'matchEnd' && isLargeFactionMode)) {
          orbitCamera.clearFreeKeys();
        }
      } else {
        accumulator.reset();
        const ph = getWorld().phase;
        input.setDisabled(inputLocked || (ph !== 'fighting' && ph !== 'warmup' && ph !== 'tlcWait'));
      }
    },
    isPaused(): boolean {
      return paused;
    },
    getSituation: situation ? () => situation.report(getWorld(), config.seed) : undefined,
    stepFrame(rawDt: number, fps: number, firstMatchElapsedSec: number): void {
      if (disposed) return;
      const frameStart = performance.now();
      ensureHudMounted();
      let world = getWorld();

      const renderDt = paused ? 0 : Math.min(Math.max(0, rawDt), 0.1);
      // Time dilation: game-time (sim-synced visuals) runs at speed x real time; camera/UI stay real-time.
      const gameSpeed = getGameSpeed();
      const gameDt = renderDt * gameSpeed;

      if (online && onlineCallbacks) {
        // Keep clock sync / resend alive even while hidden or loading.
        online.client.tickSync(performance.now());
      }

      if (modelsReady && !paused && !document.hidden) {
        if (fightBannerTimer > 0) {
          fightBannerTimer = Math.max(0, fightBannerTimer - gameDt);
        }

        let alpha = 1;
        if (online && onlineCallbacks) {
          online.client.stepPrediction(performance.now(), onlineCallbacks, 8);
          alpha = online.client.getRenderAlpha();
          world = getWorld();
          for (let i = 0; i < world.fighters.length; i += 1) {
            const f = world.fighters[i]!;
            currPoses[i]!.x = f.x;
            currPoses[i]!.z = f.z;
            currPoses[i]!.facing = f.facing;
            if (Math.hypot(f.x - prevPoses[i]!.x, f.z - prevPoses[i]!.z) > 2.5) {
              prevPoses[i]!.x = currPoses[i]!.x;
              prevPoses[i]!.z = currPoses[i]!.z;
              prevPoses[i]!.facing = currPoses[i]!.facing;
            }
          }
          for (let i = 0; i < world.bosses.length && i < bossCurrPoses.length; i += 1) {
            const b = world.bosses[i]!;
            bossCurrPoses[i]!.x = b.x;
            bossCurrPoses[i]!.z = b.z;
            bossCurrPoses[i]!.facing = b.facing;
            if (Math.hypot(b.x - bossPrevPoses[i]!.x, b.z - bossPrevPoses[i]!.z) > 2.5) {
              bossPrevPoses[i]!.x = bossCurrPoses[i]!.x;
              bossPrevPoses[i]!.z = bossCurrPoses[i]!.z;
              bossPrevPoses[i]!.facing = bossCurrPoses[i]!.facing;
            }
          }
          syncPhaseAndInput(world);
        } else {
          const _p0 = pNow();
          alpha = accumulator.advance(rawDt * gameSpeed, stepOneTick);
          pAdd('sim.step', _p0);
        }

        if (world.phase === 'countdown' && world.config.countdownTicks > 0 && !isTamLoMode) {
          const progress = 1 - world.phaseTicksLeft / Math.max(1, world.config.countdownTicks);
          orbitCamera.setDesiredPose(initialYaw, 46 - 6 * progress, 20.5 - 6.0 * progress);
        }

        const _p1 = pNow();
        presenter?.update(seenBy(world), prevPoses, currPoses, alpha, gameDt, sceneHandle.camera, bossPrevPoses, bossCurrPoses);
        pAdd('presenter.update(total)', _p1);

        if (matchEndWaitTimer > 0) {
          matchEndWaitTimer = Math.max(0, matchEndWaitTimer - renderDt);
          if (matchEndWaitTimer === 0 && !matchCompletedNotified) {
            matchCompletedNotified = true;
            const endWorld = online ? getConfirmedWorld() : world;
            const base = statsTracker.buildSummary(
              world,
              playerVariant,
              opponentVariant,
              opponentKind,
              config.aiDifficulty,
              config.opponentPotions,
              isTamLoMode ? 'tamLo' : isTlcMode ? 'theLucChien' : config.mode,
              config.teamSize
            );
            let sc0 = endWorld.scores[0];
            let sc1 = endWorld.scores[1];
            if (isTamLoMode) {
              sc0 = 0;
              sc1 = 0;
              for (const f of endWorld.fighters) {
                if (f.teamId === 0) sc0 += f.stats.kills;
                else sc1 += f.stats.kills;
              }
            }
            opts.onMatchComplete?.({
              ...base,
              scores: [sc0, sc1],
              participants: endWorld.fighters.map((f) => ({
                id: f.id,
                name: f.name,
                teamId: f.teamId,
                kills: f.stats.kills,
                deaths: f.stats.deaths,
                damage: f.stats.damage,
                bestKep: f.stats.bestKep,
                characterId: f.characterId,
                tier: f.tier,
                contribution: f.stats.contribution,
                ...(isTamLoMode ? { level: f.level, items: [...f.inv.slots], goldEarned: f.inv.goldEarned, assists: f.stats.assists } : {}),
              })),
              localFighterId: viewerId,
              winnerTeam: isTamLoMode
                ? ((endWorld.winner as 0 | 1 | null) ?? null)
                : isTlcMode
                  ? ((endWorld.winner as 0 | 1 | null) ?? (sc0 === sc1 ? null : sc0 > sc1 ? 0 : 1))
                  : (sc0 === sc1 ? null : sc0 > sc1 ? 0 : 1),
              winReason: endWorld.winReason ?? (isTamLoMode ? 'nexus' : isTlcMode ? 'points' : null),
            });
          }
        }
      }

      // 90: behind the result screen the match stands still but the free camera still moves: work out again who is in the picture.
      if (modelsReady && paused && !document.hidden && world.phase === 'matchEnd' && isLargeFactionMode) {
        presenter?.update(seenBy(world), prevPoses, currPoses, 1, 0, sceneHandle.camera, bossPrevPoses, bossCurrPoses);
      }

      // Camera target: follow local fighter when alive; enter free camera at death pose when dead.
      const localPlayer =
        world.fighters.find((f) => f.id === (spectate ? (watchedId ?? 0) : localPlayerId)) ?? world.fighters[0];
      const roundChangedForCam =
        world.round !== lastCamRound ||
        (lastCamPhase === 'roundEnd' && world.phase !== 'roundEnd' && world.phase !== 'matchEnd');
      let isFreeCam = watchedId === null;
      if (!spectate) {
        isFreeCam = syncMatchCamera(
          orbitCamera,
          world,
          localPlayerId,
          (id) => {
            if (presenter) return presenter.getRenderPos(id);
            const f = findAnyCombatTarget(world, id);
            return f ? { x: f.x, z: f.z } : { x: 0, z: 0 };
          },
          roundChangedForCam ? getRoundResetPose(world) : undefined,
          isTamLoMode ? minimapLook : null,
          isTamLoMode && !paused && input.isTeleportAiming()
        );
      } else if (watchedId !== null) {
        const p = getFighterPos(watchedId);
        orbitCamera.setTarget(p.x, CAMERA_LIMITS.lowTargetY, p.z);
      }
      lastCamRound = world.round;
      // 28: minimap move destination "+" (ground): until arrival / another order / death, at most 6s
      if (minimapDest) {
        const ageMs = performance.now() - minimapDest.sinceMs;
        const dead = localPlayer.state === 'dead' || localPlayer.state === 'respawnHidden' || localPlayer.hp <= 0;
        const near = (p: { readonly x: number; readonly z: number } | null): boolean =>
          p !== null && Math.hypot(p.x - minimapDest!.x, p.z - minimapDest!.z) <= MINIMAP_DEST_MATCH_M;
        const stillGoing = near(localPlayer.moveTarget) || near(localPlayer.rememberedMove);
        if (dead || ageMs > MINIMAP_DEST_MAX_MS || (ageMs > MINIMAP_DEST_GRACE_MS && !stillGoing)) minimapDest = null;
      }
      markers.setDestMarker(minimapDest !== null, minimapDest?.x ?? 0, minimapDest?.z ?? 0);
      lastCamPhase = world.phase;
      // 66: Keep free camera interactive at matchEnd in Tam Lộ / Thế Lực Chiến even while paused for the result overlay.
      const camDt =
        paused && !(world.phase === 'matchEnd' && isLargeFactionMode)
          ? 0
          : Math.min(Math.max(0, rawDt), 0.1);
      orbitCamera.update(camDt);

      const activeTargetId =
        !isFreeCam && localPlayer.targetId !== null ? localPlayer.targetId : null;
      const targetActor =
        activeTargetId !== null ? findAnyCombatTarget(world, activeTargetId) : undefined;
      if (targetActor && isActorActive(targetActor) && isTargetVisibleToFighter(seenBy(world), localPlayer, targetActor)) {
        const tPos = presenter
          ? presenter.getRenderPos(targetActor.id)
          : { x: targetActor.x, z: targetActor.z };
        const extra = bossExtraRadius(targetActor);
        const fScale = presenter?.getFighterScale?.(targetActor.id) ?? 1;
        markers.setTargetIndicator(true, tPos.x, tPos.z, (extra > 0 ? 1 + extra * 0.9 : 1) * fScale);
      } else if (isTamLoMode && activeTargetId !== null && findTamLoWardByTargetId(world, activeTargetId)) {
        // 27: a locked enemy Mắt canh gets the same target ring (smaller).
        const wd = findTamLoWardByTargetId(world, activeTargetId)!;
        markers.setTargetIndicator(true, wd.x, wd.z, 0.6);
      } else {
        markers.setTargetIndicator(false, 0, 0);
      }

      input.refreshHover();
      const hoveredId = input.getHoveredTargetId();
      const hoveredActor =
        hoveredId !== null ? findAnyCombatTarget(world, hoveredId) : undefined;
      if (hoveredActor && isActorActive(hoveredActor) && isActorVisibleToTeam(world, hoveredActor, localTeamId)) {
        const hBounds = getFighterPickBounds(hoveredActor.id);
        const extra = bossExtraRadius(hoveredActor);
        const hScale = presenter?.getFighterScale?.(hoveredActor.id) ?? 1;
        markers.setHoverIndicator(true, hBounds.x, hBounds.z, (extra > 0 ? 1 + extra * 0.9 : 1) * hScale);
      } else if (isTamLoMode && hoveredId !== null && findTamLoWardByTargetId(world, hoveredId)) {
        const wd = findTamLoWardByTargetId(world, hoveredId)!;
        markers.setHoverIndicator(true, wd.x, wd.z, 0.6);
      } else {
        markers.setHoverIndicator(false, 0, 0);
      }
      markers.setWarmupZones(
        !isLargeFactionMode && world.phase === 'warmup'
          ? Math.min(1, world.phaseTicksLeft / 30) * Math.min(1, (world.config.warmupTicks - world.phaseTicksLeft + 1) / 20)
          : 0,
      );
      markers.update(paused ? 0 : renderDt);
      // 24a: Mắt canh targeting preview (key J / ward slot) follows the cursor.
      if (isTamLoMode && tamLoEntities) tamLoEntities.setWardAim(paused ? null : input.getWardAim());
      if (isTamLoMode && presenter) {
        const aAim = paused ? null : input.getArrowAim();
        presenter.setArrowAim?.(aAim ? { dx: aAim.dx, dz: aAim.dz } : null);
      }
      if (isTamLoMode && markers.setSkySwordIndicators) {
        const skyState = !paused ? input.getSkySwordState() : null;
        if (skyState) {
          const selfPos = getFighterPos(localPlayerId);
          const chasePos = skyState.targetId !== null ? getFighterPos(skyState.targetId) : null;
          markers.setSkySwordIndicators(true, selfPos.x, selfPos.z, skyState.range, chasePos);
        } else {
          markers.setSkySwordIndicators(false, 0, 0, 5, null);
        }
      }
      if (wardAimHintEl) {
        const arrowAimOn = !paused && input.isArrowAiming();
        const skyOn = !paused && input.isSkySwordActive();
        const tpAim = !paused && input.isTeleportAiming();
        const wAim = !paused && input.isWardAiming();
        const want = arrowAimOn || skyOn || tpAim || wAim ? 'block' : 'none';
        if (wardAimHintEl.style.display !== want) wardAimHintEl.style.display = want;
        if (arrowAimOn) {
          const msg = t('tamLo.xuyenVanTien.aimHint');
          if (wardAimHintEl.textContent !== msg) wardAimHintEl.textContent = msg;
          wardAimHintEl.style.borderColor = '#7dd3fc';
          wardAimHintEl.style.color = '#e0f2fe';
        } else if (skyOn) {
          const msg = t('tamLo.thienKiem.aimHint');
          if (wardAimHintEl.textContent !== msg) wardAimHintEl.textContent = msg;
          wardAimHintEl.style.borderColor = '#facc15';
          wardAimHintEl.style.color = '#fef9c3';
        } else if (tpAim) {
          const msg = t('subSkill.tpAimHint');
          if (wardAimHintEl.textContent !== msg) wardAimHintEl.textContent = msg;
          wardAimHintEl.style.borderColor = '#4ade80';
          wardAimHintEl.style.color = '#dcfce7';
        } else if (wAim) {
          const msg = t('tamLo.ward.aimHint');
          if (wardAimHintEl.textContent !== msg) wardAimHintEl.textContent = msg;
          wardAimHintEl.style.borderColor = '#4ade80';
          wardAimHintEl.style.color = '#dcfce7';
        }
      }

      const _p2 = pNow();
      sceneHandle.update(camDt, orbitCamera.getTarget());
      pAdd('sceneHandle.update(render)', _p2);
      const _p3 = pNow();
      combatOverlay.syncNametags(seenBy(world), getFighterPos, viewerId, hoveredId);
      // The picture's own size, so names and HP bars stay on the heroes whatever the browser reports.
      sceneHandle.renderer.getSize(overlaySize);
      combatOverlay.update(sceneHandle.camera, paused ? 0 : gameDt, overlaySize.x, overlaySize.y);
      pAdd('combatOverlay', _p3);
      if (perf.on) perf.frames += 1;
      syncCountdownDisplay();
      if (isTamLoMode) {
        // 16an: the 3D view goes black-and-white while the local hero is dead (HUD stays in colour).
        const lf = world.fighters.find((f) => f.id === localPlayerId);
        const dead = !spectate && !!lf && (lf.state === 'dead' || lf.state === 'respawnHidden') && world.phase !== 'matchEnd';
        const want = dead ? 'grayscale(1)' : '';
        if (sceneHandle.domElement.style.filter !== want) sceneHandle.domElement.style.filter = want;
      }
      statsOverlay.update(fps, online ? online.client.getDebugStats(performance.now()) : null);

      if (debugHud) {
        debugHud.update(world, {
          fps,
          hit: counters.hit,
          kep: counters.kep,
          kepRelease: counters.kepRelease,
          kepLost: counters.kepLost,
          whiff: counters.whiff,
          totalDamageP0: counters.damageDealt[0],
          scriptMode,
          scriptDone: scriptRunner?.done ?? false,
          recentEvents,
          net: online ? online.client.getDebugStats(performance.now()) : null,
        });
      } else if (matchHud) {
        // Medium/Thấp: HUD bars/timers refresh every other frame (invisible at 30+ Hz, halves the DOM work).
        hudFrame += 1;
        hudPendingDt += paused ? 0 : gameDt;
        if (sceneHandle.getQuality() === 'high' || (hudFrame & 1) === 0) {
          matchHud.update(seenBy(world), hudPendingDt, firstMatchElapsedSec, null, watchedId);
          touchControls?.update(world);
          hudPendingDt = 0;
        }
      }

      if (roundSummaryScreen) {
        if (world.phase === 'roundEnd') {
          const confWorld = online ? getConfirmedWorld() : world;
          const confirmedSummary =
            confWorld.phase === 'roundEnd' ? roundStatsTracker.getLastRoundSummary() : null;
          roundSummaryScreen.update(
            confirmedSummary ?? roundStatsTracker.buildProvisionalSummary(world),
            world.phaseTicksLeft
          );
        } else {
          roundSummaryScreen.update(null);
        }
      }
      if (!paused) perfProbe.frame(performance.now() - frameStart);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (isTamLoMode) sceneHandle.domElement.style.filter = '';
      window.clearTimeout(heavyLoadTimer);
      endHeavyLoad();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      input.dispose();
      markers.dispose();
      combatOverlay.dispose();
      statsOverlay.dispose();
      perfProbe.dispose();
      debugHud?.dispose();
      touchControls?.dispose();
      spectateAbort.abort();
      spectatorBar?.dispose();
      matchHud?.unmount();
      countdownOverlay?.unmount();
      roundSummaryScreen?.unmount();
      roundSummaryScreen = null;
      presenter?.dispose();
      tamLoEntities?.dispose();
      tamLoEntities = null;
      wardAimHintEl?.remove();
      wardAimHintEl = null;
      vfx?.dispose();
      vfx = null;
      for (const c of controllers) {
        c.dispose();
      }
      controllers = [];
      for (const m of models) {
        m.group.removeFromParent();
        m.rig.skeleton.dispose();
        m.dispose();
      }
      models = [];
      for (const c of bossControllers) {
        c.dispose();
      }
      bossControllers = [];
      for (const m of bossModels) {
        m.group.removeFromParent();
        m.rig.skeleton.dispose();
        m.dispose();
      }
      bossModels = [];
      orbitCamera.dispose();
      if (isDebug && isTamLoMode && typeof window !== 'undefined') {
        delete (window as unknown as Record<string, unknown>).__tamLoDebug;
      }
      sceneHandle.renderer.renderLists.dispose();
    },
  };
}

/**
 * Mounts standalone match directly (used by `?debug=1`, `?debug=1&script=kep|chay`, and `?dummy=pot`).
 */
function mountArenaMatchLocal(searchParams: URLSearchParams, online?: OnlineMatchBinding): () => void {
  const isDebug = searchParams.get('debug') === '1';
  const scriptMode = parseScriptParam(searchParams);
  const opponentPotions = searchParams.get('dummy') === 'pot';
  const aiParam = parseAiDifficultyParam(searchParams);
  const opponentKind: OpponentKind = aiParam !== null ? 'ai' : 'dummy';
  const aiDifficulty: AiDifficulty = aiParam ?? 'normal';
  const seed = Math.round(parseNumberParam(searchParams, 'seed', 7));
  const charParam = searchParams.get('char');
  const oppParam = searchParams.get('opp');
  const playerCharacter = charParam && isCharacterSelectable(charParam) ? charParam : undefined;
  const opponentCharacter = oppParam && isCharacterSelectable(oppParam) ? oppParam : undefined;

  const settingsStore = createSettingsStore();
  const qParam = searchParams.get('quality');
  if (isQualitySetting(qParam)) {
    settingsStore.update({ quality: qParam });
  }
  const audioEngine = getSharedAudioEngine();
  const uiAudio = createUiAudioController(audioEngine, settingsStore);
  void audioEngine.playMusic('bgm_battle', 0.4);

  const sceneHandle = createArenaScene(document.body, {
    quality: settingsStore.get().quality,
  });

  const modeParam = searchParams.get('mode');
  const debugMode =
    modeParam === 'theLucChien'
      ? 'theLucChien'
      : modeParam === 'tamLo'
        ? 'tamLo'
        : modeParam === 'team'
          ? 'team'
          : 'solo';
  const playerTeam: 0 | 1 = searchParams.get('team') === '1' ? 1 : 0;

  const session = createMatchSession({
    sceneHandle,
    container: document.body,
    config: {
      characterId: 'thuong',
      playerCharacter,
      opponentCharacter,
      playerVariant: playerTeam === 1 ? 'crimson' : 'azure',
      rounds: 3,
      opponentKind,
      aiDifficulty,
      opponentPotions,
      seed,
      mode: debugMode,
      playerTeam,
      teamSize: DEFAULT_MATCH_CONFIG.teamSize,
      blueAiDifficulties: DEFAULT_MATCH_CONFIG.blueAiDifficulties,
      redAiDifficulties: DEFAULT_MATCH_CONFIG.redAiDifficulties,
      blueBotCharacters: DEFAULT_MATCH_CONFIG.blueBotCharacters,
      redBotCharacters: DEFAULT_MATCH_CONFIG.redBotCharacters,
    },
    countdownTicks: 0,
    isDebug,
    scriptMode,
    online,
    settingsStore,
    uiAudio,
    ...(searchParams.has('yaw') ? { initialYaw: parseNumberParam(searchParams, 'yaw', 0) } : {}),
    ...(searchParams.has('pitch') ? { initialPitchDeg: parseNumberParam(searchParams, 'pitch', 40) } : {}),
    ...(searchParams.has('dist') ? { initialDistance: parseNumberParam(searchParams, 'dist', 14.5) } : {}),
  });

  let currentFps = 0;
  let rafId = 0;
  let lastFrameTime = performance.now();
  let fpsWindowStart = lastFrameTime;
  let frameCount = 0;
  let disposed = false;

  const debugState: GameDebugState = Object.freeze({
    get ready() {
      return session.ready;
    },
    get flowState() {
      return 'match';
    },
    get fps() {
      return currentFps;
    },
    get drawCalls() {
      return sceneHandle.getDrawCalls();
    },
    get triangles() {
      return sceneHandle.getTriangles();
    },
    get sceneObjects() {
      return sceneHandle.scene.children.length;
    },
    get camera() {
      return session.cameraPose;
    },
    get sim() {
      return session.simDebugState;
    },
    get net() {
      return online ? online.client.getDebugStats() : null;
    },
    get confirmedHash() {
      const cw = online?.client.confirmedWorld;
      return cw ? (online?.client.getConfirmedHash(cw.tick) ?? null) : null;
    },
  });

  Object.defineProperty(window, '__game', {
    value: debugState,
    writable: false,
    configurable: true,
    enumerable: true,
  });

  const syncDebugDataset = (): void => {
    if (!isDebug) return;
    const pose = session.cameraPose;
    const sim = session.simDebugState;
    const ds = sceneHandle.domElement.dataset;
    ds.ready = session.ready ? 'true' : 'false';
    ds.fps = String(currentFps);
    ds.drawCalls = String(sceneHandle.getDrawCalls());
    ds.triangles = String(sceneHandle.getTriangles());
    ds.tick = String(sim.tick);
    ds.hit = String(sim.hit);
    ds.kep = String(sim.kep);
    ds.kepRelease = String(sim.kepRelease);
    ds.kepLost = String(sim.kepLost);
    ds.cancel = String(sim.cancel);
    ds.whiff = String(sim.whiff);
    ds.kepWindow = sim.kepWindow ? 'true' : 'false';
    ds.totalDamage = String(sim.totalDamage);
    ds.anim0 = sim.anims[0];
    ds.anim1 = sim.anims[1];
    ds.camYaw = pose.yaw.toFixed(3);
    ds.camPitch = pose.pitchDeg.toFixed(2);
    ds.camDist = pose.distance.toFixed(2);
  };

  session.startHud();

  void session
    .loadAndWarmup()
    .then(() => {
      if (disposed) return;
      lastFrameTime = performance.now();
      fpsWindowStart = lastFrameTime;
      syncDebugDataset();
    })
    .catch((err) => {
      console.error('Failed to load match character models:', err);
    });

  let elapsedMatchSec = 0;

  const animate = (now: number): void => {
    if (disposed) return;
    const rawDt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    if (session.ready && !session.isPaused()) {
      elapsedMatchSec += Math.min(rawDt, 0.1);
    }

    session.stepFrame(rawDt, currentFps, elapsedMatchSec);

    frameCount += 1;
    const elapsedMs = now - fpsWindowStart;
    if (elapsedMs >= 1000) {
      currentFps = Math.round((frameCount * 1000) / elapsedMs);
      frameCount = 0;
      fpsWindowStart = now;
    }
    syncDebugDataset();
    rafId = requestAnimationFrame(animate);
  };

  syncDebugDataset();
  rafId = requestAnimationFrame(animate);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    session.dispose();
    uiAudio.dispose();
    sceneHandle.dispose();
  };
}

function parseIntParam(params: URLSearchParams, key: string, fallback: number, lo: number, hi: number): number {
  const v = Math.round(parseNumberParam(params, key, fallback));
  return Math.max(lo, Math.min(hi, v));
}

/**
 * `?online=ws://host:port&room=&team=0|1&size=1..5&name=` joins an authoritative server room.
 * Waiting overlay is temporary (9c replaces it with the lobby UI): host presses B to fill empty slots with bots
 * (the server also fills them automatically after 10s).
 */
export function mountArenaMatch(searchParams: URLSearchParams): () => void {
  const onlineUrl = searchParams.get('online');
  if (!onlineUrl) return mountArenaMatchLocal(searchParams);

  const roomId = (searchParams.get('room') ?? 'test').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'test';
  const team = (parseIntParam(searchParams, 'team', 0, 0, 1) === 1 ? 1 : 0) as 0 | 1;
  const size = parseIntParam(searchParams, 'size', 1, 1, 5);
  const name = (searchParams.get('name') ?? '').slice(0, 24);
  const fault = parseNetFaultParams(searchParams);

  const overlay = document.createElement('div');
  overlay.dataset.testid = 'online-wait';
  overlay.style.cssText =
    'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;' +
    'gap:8px;background:#0b1220;color:#e5e7eb;font:16px sans-serif;z-index:50;text-align:center';
  overlay.textContent = 'Đang kết nối máy chủ...';
  document.body.appendChild(overlay);

  let disposeMatch: (() => void) | null = null;
  let disposed = false;
  const conn = createBrowserWsConnection(onlineUrl, fault);
  const client = createNetMatchClient(conn, {
    roomId,
    team,
    size,
    name,
    noCountdown: searchParams.get('countdown') === '0',
  });

  const onKey = (ev: KeyboardEvent): void => {
    if ((ev.key === 'b' || ev.key === 'B') && client.stage === 'waiting' && client.isHost) {
      client.requestStartBots();
    }
  };
  window.addEventListener('keydown', onKey);

  client.onRoomInfo((info) => {
    overlay.textContent =
      `Phòng ${info.roomId}: ${info.humanCount}/${info.totalSlots} người` +
      (info.secondsLeft > 0 ? ` - máy tự vào sau ${info.secondsLeft}s` : '') +
      (info.isHost ? ' - bấm B để thêm máy ngay' : '');
  });
  client.onError((msg) => {
    overlay.textContent = `Lỗi mạng: ${msg}`;
    overlay.style.display = 'flex';
  });
  client.onMatchStart((info) => {
    if (disposed || disposeMatch) return;
    overlay.remove();
    disposeMatch = mountArenaMatchLocal(searchParams, {
      client,
      localFighterId: info.localFighterId,
      fighters: info.fighters,
      seed: info.seed,
      config: info.config,
    });
  });

  return () => {
    disposed = true;
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    disposeMatch?.();
    client.dispose();
  };
}
