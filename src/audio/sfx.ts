import { synthesizeKepWindowCue } from './legacySynth';
import { EMPTY_AUDIO_MANIFEST, type AudioManifest } from './manifest';
import { SFX_TABLE, type SfxBus, type SfxId, type SfxVolumeOverrides } from './sfxTable';

export { SFX_IDS, SFX_TABLE, type SfxBus, type SfxId, type SfxKind, type SfxTableEntry, type SfxVolumeOverrides } from './sfxTable';

const PITCH_JITTER_SPREAD = 0.03; // ±3%
const MAX_GLOBAL_ACTIVE_VOICES = 24;

/**
 * Pure visual/audio PRNG (LCG) isolated from simulation RNG.
 */
export function createAudioRng(seed = 0x51a7b3c9): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Picks a random index in `[0, count - 1]` without repeating `lastIndex` back-to-back when `count >= 2`.
 */
export function pickVariantIndex(
  count: number,
  lastIndex: number | undefined,
  rand: () => number
): number {
  if (count <= 0) return -1;
  if (count === 1) return 0;
  if (lastIndex === undefined || lastIndex < 0 || lastIndex >= count) {
    return Math.min(count - 1, Math.floor(rand() * count));
  }
  const offset = 1 + Math.min(count - 2, Math.floor(rand() * (count - 1)));
  return (lastIndex + offset) % count;
}

function clampGain(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(0, Math.min(2, v));
}

function looksLikeNonAudioResponse(buf: ArrayBuffer, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (
    ct.includes('text/html') ||
    ct.includes('text/plain') ||
    ct.includes('application/javascript') ||
    ct.includes('application/json')
  ) {
    return true;
  }
  if (buf.byteLength < 32) return true;
  const head = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  // Reject HTML SPA fallback (`<!doctype` / `<html`)
  return head[0] === 0x3c;
}

interface ActiveVoice {
  readonly id: SfxId;
  readonly priority: number;
  readonly startedAt: number;
  readonly endTime: number;
  readonly source: AudioBufferSourceNode;
  readonly gainNode: GainNode;
  ended: boolean;
}

export interface SfxBusTargets {
  readonly sfx: AudioNode;
  readonly voice: AudioNode;
  readonly ui: AudioNode;
}

export interface SfxPlayerOptions {
  readonly fetcher?: typeof fetch;
  readonly rand?: () => number;
}

export interface SfxPlayerHandle {
  setManifest(manifest: AudioManifest): void;
  setVolumeOverrides(overrides: SfxVolumeOverrides): void;
  getEffectiveGain(id: SfxId): number;
  preload(ctx: AudioContext | null): Promise<number>;
  play(id: SfxId, ctx: AudioContext, buses: SfxBusTargets): boolean;
  getLoadedCount(): number;
  getActiveVoiceCount(id?: SfxId): number;
  dispose(): void;
}

function stopAndDisconnectVoice(v: ActiveVoice): void {
  if (v.ended) return;
  v.ended = true;
  try {
    v.source.stop();
  } catch {
    // Ignore already stopped source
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
}

export function createSfxPlayer(opts: SfxPlayerOptions = {}): SfxPlayerHandle {
  const fetcher = opts.fetcher ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  const rand = opts.rand ?? createAudioRng(0x51a7b3c9);

  let manifest: AudioManifest = EMPTY_AUDIO_MANIFEST;
  let volumeOverrides: SfxVolumeOverrides = {};
  let disposed = false;

  const rawBuffers = new Map<string, ArrayBuffer>();
  const decodedBuffers = new Map<string, AudioBuffer>();
  const rawPromises = new Map<string, Promise<ArrayBuffer | null>>();
  const decodePromises = new Map<string, Promise<AudioBuffer | null>>();
  const lastVariantIdx = new Map<SfxId, number>();
  const activeVoices: ActiveVoice[] = [];

  const pruneFinishedVoices = (nowTime: number): void => {
    for (let i = activeVoices.length - 1; i >= 0; i -= 1) {
      const v = activeVoices[i]!;
      if (v.ended || nowTime >= v.endTime) {
        activeVoices.splice(i, 1);
      }
    }
  };

  const fetchRawBuffer = (url: string): Promise<ArrayBuffer | null> => {
    if (disposed || !fetcher) return Promise.resolve(null);
    const cached = rawBuffers.get(url);
    if (cached) return Promise.resolve(cached);
    const existing = rawPromises.get(url);
    if (existing) return existing;

    const p = (async () => {
      try {
        const resp = await fetcher(url);
        if (!resp || !resp.ok) return null;
        const ct = resp.headers?.get?.('content-type') ?? '';
        const buf = await resp.arrayBuffer();
        if (disposed || looksLikeNonAudioResponse(buf, ct)) {
          return null;
        }
        rawBuffers.set(url, buf);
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

  const loadAndDecodeUrl = (url: string, ctx: AudioContext | null): Promise<AudioBuffer | null> => {
    if (disposed) return Promise.resolve(null);
    const existingBuf = decodedBuffers.get(url);
    if (existingBuf) return Promise.resolve(existingBuf);
    if (!ctx) {
      return fetchRawBuffer(url).then(() => null);
    }
    const existingDec = decodePromises.get(url);
    if (existingDec) return existingDec;

    const p = (async () => {
      try {
        const raw = await fetchRawBuffer(url);
        if (!raw || disposed) return null;
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        if (!decoded || disposed) return null;
        decodedBuffers.set(url, decoded);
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

  const getEffectiveGain = (id: SfxId): number => {
    const entry = SFX_TABLE[id];
    const override = volumeOverrides[id];
    return clampGain(override !== undefined ? override : entry.defaultGain);
  };

  const getBusNode = (bus: SfxBus, buses: SfxBusTargets): AudioNode => {
    switch (bus) {
      case 'voice':
        return buses.voice;
      case 'ui':
        return buses.ui;
      default:
        return buses.sfx;
    }
  };

  const enforcePolyphony = (
    id: SfxId,
    priority: number,
    maxPolyphony: number,
    nowTime: number
  ): boolean => {
    pruneFinishedVoices(nowTime);

    const sameIdVoices = activeVoices.filter((v) => v.id === id);
    while (sameIdVoices.length >= Math.max(1, maxPolyphony)) {
      const oldest = sameIdVoices.shift()!;
      stopAndDisconnectVoice(oldest);
      const idx = activeVoices.indexOf(oldest);
      if (idx >= 0) activeVoices.splice(idx, 1);
    }

    if (activeVoices.length >= MAX_GLOBAL_ACTIVE_VOICES) {
      let victimIdx = -1;
      for (let i = 0; i < activeVoices.length; i += 1) {
        const cand = activeVoices[i]!;
        if (cand.priority <= priority) {
          if (
            victimIdx < 0 ||
            cand.priority < activeVoices[victimIdx]!.priority ||
            (cand.priority === activeVoices[victimIdx]!.priority &&
              cand.startedAt < activeVoices[victimIdx]!.startedAt)
          ) {
            victimIdx = i;
          }
        }
      }
      if (victimIdx < 0) {
        return false;
      }
      const victim = activeVoices[victimIdx]!;
      stopAndDisconnectVoice(victim);
      activeVoices.splice(victimIdx, 1);
    }

    return true;
  };

  return {
    setManifest(nextManifest: AudioManifest): void {
      manifest = nextManifest;
      const activeUrls = new Set<string>();
      for (const urls of Object.values(manifest.sfx)) {
        if (!urls) continue;
        for (const u of urls) activeUrls.add(u);
      }
      for (const url of Array.from(rawBuffers.keys())) {
        if (!activeUrls.has(url)) rawBuffers.delete(url);
      }
      for (const url of Array.from(decodedBuffers.keys())) {
        if (!activeUrls.has(url)) decodedBuffers.delete(url);
      }
      lastVariantIdx.clear();
    },

    setVolumeOverrides(overrides: SfxVolumeOverrides): void {
      volumeOverrides = { ...overrides };
    },

    getEffectiveGain,

    async preload(ctx: AudioContext | null): Promise<number> {
      if (disposed) return 0;
      const urls = new Set<string>();
      for (const list of Object.values(manifest.sfx)) {
        if (!list) continue;
        for (const u of list) urls.add(u);
      }
      if (urls.size === 0) return 0;

      let loadedCount = 0;
      await Promise.all(
        Array.from(urls).map(async (url) => {
          if (ctx) {
            const decoded = await loadAndDecodeUrl(url, ctx);
            if (decoded) loadedCount += 1;
          } else {
            const raw = await fetchRawBuffer(url);
            if (raw) loadedCount += 1;
          }
        })
      );
      return loadedCount;
    },

    play(id: SfxId, ctx: AudioContext, buses: SfxBusTargets): boolean {
      if (disposed) return false;
      const entry = SFX_TABLE[id];
      const gainVal = getEffectiveGain(id);
      if (gainVal <= 0) return false;

      const variants = manifest.sfx[id];
      if (!variants || variants.length === 0) {
        // Only `kep_window` keeps temporary legacy synthesis when user audio files are missing
        if (id === 'kep_window') {
          synthesizeKepWindowCue(ctx, getBusNode(entry.bus, buses), rand, gainVal);
          return true;
        }
        return false;
      }

      const chosenIdx = pickVariantIndex(variants.length, lastVariantIdx.get(id), rand);
      if (chosenIdx < 0) return false;

      let playIdx = chosenIdx;
      let buffer = decodedBuffers.get(variants[playIdx]!);

      if (!buffer) {
        // Kick async load/decode for the selected variant
        void loadAndDecodeUrl(variants[playIdx]!, ctx);
        // Check if another variant is already decoded so playback stays responsive
        const fallbackIdx = variants.findIndex((u, idx) => idx !== playIdx && decodedBuffers.has(u));
        if (fallbackIdx >= 0) {
          playIdx = fallbackIdx;
          buffer = decodedBuffers.get(variants[fallbackIdx]!);
        }
      }

      if (!buffer) {
        if (id === 'kep_window') {
          synthesizeKepWindowCue(ctx, getBusNode(entry.bus, buses), rand, gainVal);
          return true;
        }
        return false;
      }

      const nowTime = ctx.currentTime || 0;
      if (!enforcePolyphony(id, entry.priority, entry.maxPolyphony, nowTime)) {
        return false;
      }

      lastVariantIdx.set(id, playIdx);

      const src = ctx.createBufferSource();
      src.buffer = buffer;

      let rate = 1.0;
      if (entry.pitchJitter) {
        rate = 1 + (rand() * 2 - 1) * PITCH_JITTER_SPREAD;
        if (src.playbackRate) {
          try {
            src.playbackRate.value = rate;
          } catch {
            // Ignore read-only mock playbackRate
          }
        }
      }

      const gainNode = ctx.createGain();
      try {
        gainNode.gain.setValueAtTime(gainVal, nowTime);
      } catch {
        gainNode.gain.value = gainVal;
      }

      src.connect(gainNode);
      gainNode.connect(getBusNode(entry.bus, buses));

      const dur = Math.max(0.02, (buffer.duration || 0.25) / Math.max(0.5, rate));
      const voice: ActiveVoice = {
        id,
        priority: entry.priority,
        startedAt: nowTime,
        endTime: nowTime + dur + 0.02,
        source: src,
        gainNode,
        ended: false,
      };
      activeVoices.push(voice);

      try {
        (src as { onended?: (() => void) | null }).onended = () => {
          voice.ended = true;
          const idx = activeVoices.indexOf(voice);
          if (idx >= 0) activeVoices.splice(idx, 1);
        };
      } catch {
        // Ignore if mock object freezes properties
      }

      try {
        src.start(0);
      } catch {
        stopAndDisconnectVoice(voice);
        const idx = activeVoices.indexOf(voice);
        if (idx >= 0) activeVoices.splice(idx, 1);
        return false;
      }

      return true;
    },

    getLoadedCount(): number {
      return decodedBuffers.size;
    },

    getActiveVoiceCount(id?: SfxId): number {
      if (id === undefined) {
        return activeVoices.filter((v) => !v.ended).length;
      }
      return activeVoices.filter((v) => !v.ended && v.id === id).length;
    },

    dispose(): void {
      disposed = true;
      for (const v of activeVoices) {
        stopAndDisconnectVoice(v);
      }
      activeVoices.length = 0;
      rawBuffers.clear();
      decodedBuffers.clear();
      rawPromises.clear();
      decodePromises.clear();
      lastVariantIdx.clear();
    },
  };
}
