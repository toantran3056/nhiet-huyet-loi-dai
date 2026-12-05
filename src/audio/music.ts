import { EMPTY_AUDIO_MANIFEST, type AudioManifest, type MusicTrackId } from './manifest';

export { type MusicTrackId } from './manifest';

export const DEFAULT_BGM_URL = '/audio/bgm.mp3';
export const DEFAULT_MUSIC_FADE_SECONDS = 1.0;

const LOOP_TRACKS: ReadonlySet<MusicTrackId> = new Set(['bgm_menu', 'bgm_battle']);

export interface MusicPlayerOptions {
  readonly bgmUrl?: string;
  readonly getContext: () => AudioContext | null;
  readonly getMusicBus: () => AudioNode | null;
  readonly fetcher?: typeof fetch;
}

export interface MusicPlayerHandle {
  setManifest(manifest: AudioManifest): void;
  preload(tracks?: readonly MusicTrackId[]): Promise<void>;
  playTrack(trackId: MusicTrackId, fadeSeconds?: number): Promise<boolean>;
  stop(fadeSeconds?: number): void;
  ensureLoaded(): Promise<boolean>;
  isLoaded(): boolean;
  isPlaying(): boolean;
  getCurrentTrack(): MusicTrackId | null;
  setMuted(muted: boolean): void;
  dispose(): void;
}

function looksLikeHtmlOrText(buf: ArrayBuffer, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (
    ct.includes('text/html') ||
    ct.includes('text/plain') ||
    ct.includes('application/javascript') ||
    ct.includes('application/json')
  ) {
    return true;
  }
  if (buf.byteLength < 64) {
    return true;
  }
  const head = new Uint8Array(buf, 0, Math.min(16, buf.byteLength));
  // Reject HTML SPA fallback (`<!doctype` / `<html`)
  return head[0] === 0x3c;
}

interface ActiveMusicVoice {
  readonly trackId: MusicTrackId;
  readonly url: string;
  readonly source: AudioBufferSourceNode;
  readonly gainNode: GainNode;
  stopTimer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
}

/**
 * Manifest-backed music player supporting menu, battle, and one-shot victory/defeat cues
 * with smooth 1s crossfades and legacy `public/audio/bgm.mp3` fallback.
 */
export function createMusicPlayer(opts: MusicPlayerOptions): MusicPlayerHandle {
  const fetcher = opts.fetcher ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);

  let manifest: AudioManifest = EMPTY_AUDIO_MANIFEST;
  const rawCache = new Map<string, ArrayBuffer>();
  const decodedCache = new Map<string, AudioBuffer>();
  const rawPromises = new Map<string, Promise<ArrayBuffer | null>>();
  const decodePromises = new Map<string, Promise<AudioBuffer | null>>();

  let desiredTrack: MusicTrackId | null = null;
  let activeVoice: ActiveMusicVoice | null = null;
  const fadingOutVoices = new Set<ActiveMusicVoice>();
  let oneShotFinished = false;
  let muted = false;
  let disposed = false;

  const resolveTrackUrl = (trackId: MusicTrackId): string | null => {
    const fromManifest = manifest.music[trackId];
    if (fromManifest) return fromManifest;
    // Preserve explicit custom `bgmUrl` option compatibility (mainly tests or legacy bgm.mp3)
    if (trackId === 'bgm_battle' && opts.bgmUrl) {
      return opts.bgmUrl;
    }
    return null;
  };

  const killVoiceImmediately = (v: ActiveMusicVoice): void => {
    if (v.stopTimer !== null) {
      clearTimeout(v.stopTimer);
      v.stopTimer = null;
    }
    if (v.stopped) return;
    v.stopped = true;
    try {
      v.source.stop();
    } catch {
      // Ignore already stopped
    }
    try {
      v.source.disconnect();
    } catch {
      // Ignore disconnect error
    }
    try {
      v.gainNode.disconnect();
    } catch {
      // Ignore disconnect error
    }
    fadingOutVoices.delete(v);
  };

  const fadeOutVoice = (v: ActiveMusicVoice, fadeSeconds: number): void => {
    if (v.stopped) return;
    const ctx = opts.getContext();
    const fade = Math.max(0, fadeSeconds);
    if (!ctx || fade <= 0.01) {
      killVoiceImmediately(v);
      return;
    }

    fadingOutVoices.add(v);
    const now = ctx.currentTime || 0;
    try {
      const curVal = Math.max(0.0001, v.gainNode.gain.value || 1);
      v.gainNode.gain.setValueAtTime(curVal, now);
      v.gainNode.gain.linearRampToValueAtTime(0.0001, now + fade);
    } catch {
      v.gainNode.gain.value = 0;
    }

    if (v.stopTimer !== null) {
      clearTimeout(v.stopTimer);
    }
    v.stopTimer = setTimeout(() => {
      killVoiceImmediately(v);
    }, Math.round(fade * 1000) + 40);
  };

  const fetchRaw = (url: string): Promise<ArrayBuffer | null> => {
    if (disposed || !fetcher) return Promise.resolve(null);
    const cached = rawCache.get(url);
    if (cached) return Promise.resolve(cached);
    const pending = rawPromises.get(url);
    if (pending) return pending;

    const p = (async () => {
      try {
        const resp = await fetcher(url);
        if (!resp || !resp.ok) return null;
        const ct = resp.headers?.get?.('content-type') ?? '';
        const buf = await resp.arrayBuffer();
        if (disposed || looksLikeHtmlOrText(buf, ct)) {
          return null;
        }
        rawCache.set(url, buf);
        return buf;
      } catch {
        return null;
      } finally {
        rawPromises.delete(url);
      }
    })();

    rawPromises.set(url, p);
    return p;
  };

  const loadTrackBuffer = (url: string, ctx: AudioContext | null): Promise<AudioBuffer | null> => {
    if (disposed) return Promise.resolve(null);
    const cached = decodedCache.get(url);
    if (cached) return Promise.resolve(cached);
    if (!ctx) {
      return fetchRaw(url).then(() => null);
    }
    const pending = decodePromises.get(url);
    if (pending) return pending;

    const p = (async () => {
      try {
        const raw = await fetchRaw(url);
        if (!raw || disposed) return null;
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        if (!decoded || disposed) return null;
        decodedCache.set(url, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        decodePromises.delete(url);
      }
    })();

    decodePromises.set(url, p);
    return p;
  };

  const startVoice = (
    trackId: MusicTrackId,
    url: string,
    buffer: AudioBuffer,
    fadeSeconds: number
  ): boolean => {
    if (disposed || muted) return false;
    const ctx = opts.getContext();
    const musicBus = opts.getMusicBus();
    if (!ctx || !musicBus) return false;

    try {
      const src = ctx.createBufferSource();
      const gainNode = ctx.createGain();
      src.buffer = buffer;
      src.loop = LOOP_TRACKS.has(trackId);

      const now = ctx.currentTime || 0;
      const fade = Math.max(0, fadeSeconds);
      if (fade > 0.01) {
        try {
          gainNode.gain.setValueAtTime(0.0001, now);
          gainNode.gain.linearRampToValueAtTime(1.0, now + fade);
        } catch {
          gainNode.gain.value = 1.0;
        }
      } else {
        try {
          gainNode.gain.setValueAtTime(1.0, now);
        } catch {
          gainNode.gain.value = 1.0;
        }
      }

      src.connect(gainNode);
      gainNode.connect(musicBus);

      const voice: ActiveMusicVoice = {
        trackId,
        url,
        source: src,
        gainNode,
        stopTimer: null,
        stopped: false,
      };

      try {
        (src as { onended?: (() => void) | null }).onended = () => {
          voice.stopped = true;
          if (activeVoice === voice) {
            activeVoice = null;
            if (!LOOP_TRACKS.has(trackId)) {
              oneShotFinished = true;
            }
          }
          fadingOutVoices.delete(voice);
        };
      } catch {
        // Ignore immutable mock properties
      }

      src.start(0);
      activeVoice = voice;
      oneShotFinished = false;
      return true;
    } catch {
      return false;
    }
  };

  const playTrack = async (
    trackId: MusicTrackId,
    fadeSeconds: number = DEFAULT_MUSIC_FADE_SECONDS
  ): Promise<boolean> => {
    if (disposed) return false;

    const isSameTrack = desiredTrack === trackId;
    desiredTrack = trackId;
    if (!isSameTrack) {
      oneShotFinished = false;
    }

    // Keep continuous playback when navigating between screens sharing the same track (e.g. Title -> Select)
    if (activeVoice && !activeVoice.stopped && activeVoice.trackId === trackId) {
      return true;
    }

    if (activeVoice && activeVoice.trackId !== trackId) {
      const prev = activeVoice;
      activeVoice = null;
      fadeOutVoice(prev, fadeSeconds);
    }

    if (muted || (!LOOP_TRACKS.has(trackId) && oneShotFinished)) {
      return false;
    }

    const url = resolveTrackUrl(trackId);
    if (!url) return false;

    const ctx = opts.getContext();
    const buffer = await loadTrackBuffer(url, ctx);
    if (!buffer || disposed || muted || desiredTrack !== trackId) {
      return false;
    }

    // Re-check if started meanwhile
    if (activeVoice && !activeVoice.stopped && activeVoice.trackId === trackId) {
      return true;
    }

    return startVoice(trackId, url, buffer, fadeSeconds);
  };

  const stop = (fadeSeconds: number = DEFAULT_MUSIC_FADE_SECONDS): void => {
    desiredTrack = null;
    oneShotFinished = false;
    if (activeVoice) {
      const prev = activeVoice;
      activeVoice = null;
      fadeOutVoice(prev, fadeSeconds);
    }
  };

  const ensureLoaded = (): Promise<boolean> => {
    const target: MusicTrackId = desiredTrack ?? 'bgm_battle';
    return playTrack(target, 0);
  };

  return {
    setManifest(nextManifest: AudioManifest): void {
      manifest = nextManifest;
      const activeUrls = new Set<string>(Object.values(manifest.music).filter((u): u is string => Boolean(u)));
      if (opts.bgmUrl) activeUrls.add(opts.bgmUrl);
      for (const u of Array.from(rawCache.keys())) {
        if (!activeUrls.has(u)) rawCache.delete(u);
      }
      for (const u of Array.from(decodedCache.keys())) {
        if (!activeUrls.has(u)) decodedCache.delete(u);
      }
    },

    async preload(tracks?: readonly MusicTrackId[]): Promise<void> {
      if (disposed) return;
      const list = tracks ?? (Object.keys(manifest.music) as MusicTrackId[]);
      const ctx = opts.getContext();
      const urls = new Set<string>();
      for (const id of list) {
        const u = resolveTrackUrl(id);
        if (u) urls.add(u);
      }
      await Promise.all(Array.from(urls).map((u) => loadTrackBuffer(u, ctx)));
    },

    playTrack,
    stop,
    ensureLoaded,

    isLoaded(): boolean {
      const target = desiredTrack ?? 'bgm_battle';
      const url = resolveTrackUrl(target);
      if (url && decodedCache.has(url)) return true;
      return decodedCache.size > 0;
    },

    isPlaying(): boolean {
      return Boolean(activeVoice && !activeVoice.stopped);
    },

    getCurrentTrack(): MusicTrackId | null {
      return activeVoice && !activeVoice.stopped ? activeVoice.trackId : null;
    },

    setMuted(nextMuted: boolean): void {
      muted = nextMuted;
      if (muted) {
        if (activeVoice) {
          killVoiceImmediately(activeVoice);
          activeVoice = null;
        }
        for (const v of Array.from(fadingOutVoices)) {
          killVoiceImmediately(v);
        }
      } else if (desiredTrack && (LOOP_TRACKS.has(desiredTrack) || !oneShotFinished)) {
        void playTrack(desiredTrack, 0.35);
      }
    },

    dispose(): void {
      disposed = true;
      if (activeVoice) {
        killVoiceImmediately(activeVoice);
        activeVoice = null;
      }
      for (const v of Array.from(fadingOutVoices)) {
        killVoiceImmediately(v);
      }
      fadingOutVoices.clear();
      rawCache.clear();
      decodedCache.clear();
      rawPromises.clear();
      decodePromises.clear();
    },
  };
}
