import { assetUrl } from '../assetUrl';
import {
  AUDIO_MANIFEST_URL,
  EMPTY_AUDIO_MANIFEST,
  SFX_VOLUMES_URL,
  fetchAudioManifest,
  fetchVolumesOverrides,
  type AudioManifest,
  type MusicTrackId,
} from './manifest';
import { createMusicPlayer, type MusicPlayerHandle } from './music';
import { createAudioRng, createSfxPlayer, type SfxBusTargets, type SfxKind } from './sfx';

export const DEFAULT_MASTER_GAIN = 0.8;
// 16u: hits and cries 20% quieter, music 15% louder than before.
export const DEFAULT_SFX_GAIN = 0.8;
export const DEFAULT_VOICE_GAIN = 0.8;
export const DEFAULT_MUSIC_GAIN = 0.46;
export const MUTE_STORAGE_KEY = 'hkghpvp.audio.muted';

export interface AudioBusNodes {
  readonly ctx: AudioContext;
  readonly masterGain: GainNode;
  readonly sfxGain: GainNode;
  readonly voiceGain: GainNode;
  readonly uiGain: GainNode;
  readonly musicGain: GainNode;
  readonly compressor: DynamicsCompressorNode;
}

export interface AudioEngineStatus {
  readonly initialized: boolean;
  readonly unlocked: boolean;
  readonly muted: boolean;
  readonly masterGain: number;
  readonly sfxGain: number;
  readonly musicGain: number;
  readonly bgmLoaded: boolean;
  readonly lastKepWindowLatencyMs: number | null;
  readonly manifestLoaded: boolean;
  readonly loadedSfxCount: number;
}

export interface AudioEngineOptions {
  readonly createContext?: () => AudioContext | null;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  readonly fetcher?: typeof fetch;
  readonly manifestUrl?: string;
  readonly volumesUrl?: string;
  readonly initialManifest?: AudioManifest;
  readonly bgmUrl?: string;
  readonly now?: () => number;
  readonly seed?: number;
}

export interface AudioEngineHandle {
  unlock(): boolean;
  attachAutoplayUnlock(target?: Pick<Window, 'addEventListener' | 'removeEventListener'>): void;
  preload(): Promise<void>;
  refreshManifest(): Promise<AudioManifest>;
  playSfx(kind: SfxKind): boolean;
  playMusic(trackId: MusicTrackId, fadeSeconds?: number): Promise<boolean>;
  stopMusic(fadeSeconds?: number): void;
  setMuted(muted: boolean): void;
  toggleMuted(): boolean;
  isMuted(): boolean;
  isUnlocked(): boolean;
  subscribe(listener: (muted: boolean) => void): () => void;
  getStatus(): AudioEngineStatus;
  getNodes(): AudioBusNodes | null;
  getMusicPlayer(): MusicPlayerHandle;
  getManifest(): AudioManifest;
  getEffectiveSfxGain(kind: SfxKind): number;
  getActiveSfxVoiceCount(kind?: SfxKind): number;
  dispose(): void;
}

function defaultCreateContext(): AudioContext | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/** iPhones mute web sound with the ring / silent switch unless the page asks to be treated as media playback (iOS 17+). */
function requestPlaybackSession(): void {
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
  } catch {
    // Unsupported: the switch keeps muting the game.
  }
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readPersistedMute(storage: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writePersistedMute(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  muted: boolean
): void {
  if (!storage) return;
  try {
    storage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

/**
 * Creates the WebAudio master/sfx/voice/ui/music bus graph with master compressor,
 * user-gesture autoplay unlock, localStorage mute persistence, Vite manifest loader,
 * per-sound `volumes.json` overrides, and crossfaded BGM playback.
 */
export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngineHandle {
  const createCtx = options.createContext ?? defaultCreateContext;
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const fetcher =
    options.fetcher ?? (typeof fetch === 'function' ? createBaseAwareFetch(fetch.bind(globalThis)) : undefined);
  const manifestUrl = options.manifestUrl ?? AUDIO_MANIFEST_URL;
  const volumesUrl = options.volumesUrl ?? SFX_VOLUMES_URL;
  const nowFn =
    options.now ??
    (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const rand = createAudioRng(options.seed ?? 0x51a7b3c9);

  let muted = readPersistedMute(storage);
  let nodes: AudioBusNodes | null = null;
  let busTargets: SfxBusTargets | null = null;
  let unlocked = false;
  let watchedCtx = false;
  let unlockTarget: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = null;
  let disposed = false;
  let lastKepWindowLatencyMs: number | null = null;
  let manifest: AudioManifest = options.initialManifest ?? EMPTY_AUDIO_MANIFEST;
  let manifestLoaded = options.initialManifest !== undefined;
  let manifestPromise: Promise<AudioManifest> | null = null;
  const listeners = new Set<(isMuted: boolean) => void>();

  let detachUnlock: (() => void) | null = null;

  const sfxPlayer = createSfxPlayer({ fetcher, rand });
  const musicPlayer = createMusicPlayer({
    bgmUrl: options.bgmUrl,
    getContext: () => nodes?.ctx ?? null,
    getMusicBus: () => nodes?.musicGain ?? null,
    fetcher,
  });

  if (options.initialManifest) {
    sfxPlayer.setManifest(options.initialManifest);
    musicPlayer.setManifest(options.initialManifest);
  }

  const applyMasterGain = (): void => {
    if (!nodes) return;
    const val = muted ? 0 : DEFAULT_MASTER_GAIN;
    try {
      nodes.masterGain.gain.setValueAtTime(val, nodes.ctx.currentTime);
    } catch {
      nodes.masterGain.gain.value = val;
    }
  };

  const ensureNodes = (): AudioBusNodes | null => {
    if (disposed) return null;
    if (nodes) return nodes;

    const ctx = createCtx();
    if (!ctx) return null;

    const masterGain = ctx.createGain();
    const sfxGain = ctx.createGain();
    const voiceGain = ctx.createGain();
    const uiGain = ctx.createGain();
    const musicGain = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();

    sfxGain.gain.value = DEFAULT_SFX_GAIN;
    voiceGain.gain.value = DEFAULT_VOICE_GAIN;
    uiGain.gain.value = 1.0;
    musicGain.gain.value = DEFAULT_MUSIC_GAIN;
    masterGain.gain.value = muted ? 0 : DEFAULT_MASTER_GAIN;

    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.15;

    // Routing:
    // 16u: voiceGain -> masterGain (settings.voiceVolume); uiGain -> sfxGain (settings.sfxVolume)
    // sfxGain / musicGain -> masterGain -> compressor -> destination
    voiceGain.connect(masterGain);
    uiGain.connect(sfxGain);
    sfxGain.connect(masterGain);
    musicGain.connect(masterGain);
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    nodes = { ctx, masterGain, sfxGain, voiceGain, uiGain, musicGain, compressor };
    busTargets = { sfx: sfxGain, voice: voiceGain, ui: uiGain };
    return nodes;
  };

  const applyManifest = async (next: AudioManifest): Promise<AudioManifest> => {
    manifest = next;
    manifestLoaded = true;
    sfxPlayer.setManifest(next);
    musicPlayer.setManifest(next);
    if (next.hasVolumes) {
      const overrides = await fetchVolumesOverrides(fetcher, volumesUrl);
      if (!disposed) {
        sfxPlayer.setVolumeOverrides(overrides);
      }
    } else {
      sfxPlayer.setVolumeOverrides({});
    }
    return next;
  };

  const refreshManifest = async (): Promise<AudioManifest> => {
    if (disposed) return EMPTY_AUDIO_MANIFEST;
    if (options.initialManifest && !manifestLoaded) {
      return applyManifest(options.initialManifest);
    }
    const fetched = await fetchAudioManifest(fetcher, manifestUrl);
    if (disposed) return EMPTY_AUDIO_MANIFEST;
    return applyManifest(fetched);
  };

  const ensureManifestLoaded = (): Promise<AudioManifest> => {
    if (manifestLoaded) return Promise.resolve(manifest);
    if (manifestPromise) return manifestPromise;
    manifestPromise = refreshManifest().finally(() => {
      manifestPromise = null;
    });
    return manifestPromise;
  };

  const preload = async (): Promise<void> => {
    if (disposed) return;
    await ensureManifestLoaded();
    if (disposed) return;
    const ctx = nodes?.ctx ?? null;
    await Promise.all([sfxPlayer.preload(ctx), musicPlayer.preload()]);
  };

  const stopWaitingForGesture = (): void => {
    detachUnlock?.();
    detachUnlock = null;
  };

  const unlock = (): boolean => {
    if (disposed) return false;
    const busNodes = ensureNodes();
    if (!busNodes) return false;
    const { ctx } = busNodes;
    const first = !unlocked;

    if (!watchedCtx) {
      watchedCtx = true;
      requestPlaybackSession();
      // iPhones stop the sound after a call, a lock or an app switch: listen for the next touch again.
      ctx.addEventListener?.('statechange', () => {
        if (disposed) return;
        if (ctx.state === 'running') stopWaitingForGesture();
        else if (unlockTarget) attachAutoplayUnlock(unlockTarget);
      });
    }
    // 'interrupted' (Safari) needs a resume as well as 'suspended'.
    if (ctx.state !== 'running' && ctx.state !== 'closed' && typeof ctx.resume === 'function') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') stopWaitingForGesture();
        })
        .catch(() => {
          // Not allowed by this gesture (a finger going down is not enough on phones): the next one tries again.
        });
    }
    if (ctx.state === 'running') stopWaitingForGesture();
    if (!first) return true;
    unlocked = true;
    applyMasterGain();
    musicPlayer.setMuted(muted);
    void preload().then(() => {
      if (!disposed && !muted && musicPlayer.getCurrentTrack() === null) {
        // Ensure any desired track queued before unlock/preload starts cleanly
        void musicPlayer.setMuted(muted);
      }
    });
    return true;
  };

  const attachAutoplayUnlock = (
    target: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = typeof window !==
    'undefined'
      ? window
      : undefined
  ): void => {
    if (disposed || !target || detachUnlock || nodes?.ctx.state === 'running') return;
    unlockTarget = target;

    // Phones accept only the end of a touch as the gesture that may start sound; computers also the press.
    const events = ['pointerdown', 'keydown', 'mousedown', 'pointerup', 'touchend', 'click'] as const;
    const onGesture = (): void => {
      unlock();
    };
    for (const evName of events) {
      target.addEventListener(evName, onGesture, { passive: true, capture: true });
    }
    detachUnlock = () => {
      for (const evName of events) {
        target.removeEventListener(evName, onGesture, { capture: true });
      }
    };
  };

  const setMuted = (nextMuted: boolean): void => {
    muted = nextMuted;
    writePersistedMute(storage, muted);
    applyMasterGain();
    musicPlayer.setMuted(muted);
    if (!muted && unlocked) {
      void preload();
    }
    for (const fn of listeners) {
      fn(muted);
    }
  };

  const playSfx = (kind: SfxKind): boolean => {
    if (disposed || muted) return false;
    const tStart = kind === 'kep_window' ? nowFn() : 0;

    // Only construct/resume AudioContext automatically if an explicit unlock occurred or a custom factory was provided
    if (!nodes) {
      if (!options.createContext) {
        return false;
      }
      if (!unlock()) return false;
    }

    const busNodes = nodes;
    if (!busNodes || !busTargets) return false;
    if (busNodes.ctx.state === 'suspended') {
      return false;
    }

    const played = sfxPlayer.play(kind, busNodes.ctx, busTargets);
    if (kind === 'kep_window' && played) {
      lastKepWindowLatencyMs = Math.max(0, nowFn() - tStart);
    }
    return played;
  };

  const playMusic = async (trackId: MusicTrackId, fadeSeconds?: number): Promise<boolean> => {
    if (disposed) return false;
    await ensureManifestLoaded();
    if (disposed) return false;
    return musicPlayer.playTrack(trackId, fadeSeconds);
  };

  const stopMusic = (fadeSeconds?: number): void => {
    musicPlayer.stop(fadeSeconds);
  };

  // Subscribe to Vite dev HMR updates when running in browser dev mode
  let disposeHmr: (() => void) | null = null;
  if (typeof import.meta !== 'undefined' && import.meta.hot && !options.initialManifest) {
    const onHmrUpdate = (payload: unknown): void => {
      if (disposed) return;
      void refreshManifest().then(() => {
        if (!disposed) {
          void preload();
        }
      });
      void payload;
    };
    import.meta.hot.on('hkgh:audio-manifest', onHmrUpdate);
    disposeHmr = () => {
      import.meta.hot?.off?.('hkgh:audio-manifest', onHmrUpdate);
    };
  }

  return {
    unlock,
    attachAutoplayUnlock,
    preload,
    refreshManifest,
    playSfx,
    playMusic,
    stopMusic,
    setMuted,
    toggleMuted(): boolean {
      setMuted(!muted);
      return muted;
    },
    isMuted(): boolean {
      return muted;
    },
    isUnlocked(): boolean {
      return unlocked;
    },
    subscribe(listener: (isMuted: boolean) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getStatus(): AudioEngineStatus {
      return {
        initialized: nodes !== null,
        unlocked,
        muted,
        masterGain: muted ? 0 : DEFAULT_MASTER_GAIN,
        sfxGain: DEFAULT_SFX_GAIN,
        musicGain: DEFAULT_MUSIC_GAIN,
        bgmLoaded: musicPlayer.isLoaded(),
        lastKepWindowLatencyMs,
        manifestLoaded,
        loadedSfxCount: sfxPlayer.getLoadedCount(),
      };
    },
    getNodes(): AudioBusNodes | null {
      return nodes;
    },
    getMusicPlayer(): MusicPlayerHandle {
      return musicPlayer;
    },
    getManifest(): AudioManifest {
      return manifest;
    },
    getEffectiveSfxGain(kind: SfxKind): number {
      return sfxPlayer.getEffectiveGain(kind);
    },
    getActiveSfxVoiceCount(kind?: SfxKind): number {
      return sfxPlayer.getActiveVoiceCount(kind);
    },
    dispose(): void {
      disposed = true;
      disposeHmr?.();
      disposeHmr = null;
      if (detachUnlock) {
        detachUnlock();
        detachUnlock = null;
      }
      listeners.clear();
      sfxPlayer.dispose();
      musicPlayer.dispose();
      if (nodes && typeof nodes.ctx.close === 'function') {
        void nodes.ctx.close().catch(() => {
          // Ignore close error
        });
      }
      nodes = null;
      busTargets = null;
      unlocked = false;
    },
  };
}

/** Default fetcher: prefixes root-relative asset URLs with Vite's base (subpath hosting). */
function createBaseAwareFetch(raw: typeof fetch): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    raw(typeof input === 'string' ? assetUrl(input) : input, init)) as typeof fetch;
}
