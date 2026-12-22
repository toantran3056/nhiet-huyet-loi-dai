import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MASTER_GAIN,
  DEFAULT_MUSIC_GAIN,
  DEFAULT_SFX_GAIN,
  MUTE_STORAGE_KEY,
  SFX_IDS,
  SFX_TABLE,
  buildAudioManifestFromFiles,
  createAudioEngine,
  createAudioToggleButton,
  type AudioManifest,
  type SfxId,
} from '../index';

interface NodeFsLike {
  mkdtempSync(prefix: string): string;
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  writeFileSync(p: string, data: string | Uint8Array): void;
  readFileSync(p: string): Uint8Array;
  existsSync(p: string): boolean;
  rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
}
interface NodeOsLike {
  tmpdir(): string;
}
interface NodePathLike {
  join(...parts: string[]): string;
}
interface ViteAudioManifestPluginModule {
  scanPublicAudioManifest(publicDir: string): AudioManifest;
  audioManifestPlugin(): {
    configResolved(config: { publicDir: string }): void;
    generateBundle(): void;
  };
}

async function loadNodeHelpers(): Promise<{
  fs: NodeFsLike;
  os: NodeOsLike;
  path: NodePathLike;
  pluginMod: ViteAudioManifestPluginModule;
}> {
  const fsId = 'node:fs';
  const osId = 'node:os';
  const pathId = 'node:path';
  const pluginId = '../../../tools/vite-audio-manifest.mjs';
  const [fs, os, path, pluginMod] = await Promise.all([
    import(/* @vite-ignore */ fsId) as Promise<NodeFsLike>,
    import(/* @vite-ignore */ osId) as Promise<NodeOsLike>,
    import(/* @vite-ignore */ pathId) as Promise<NodePathLike>,
    import(/* @vite-ignore */ pluginId) as Promise<ViteAudioManifestPluginModule>,
  ]);
  return { fs, os, path, pluginMod };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

interface MockParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
}

function makeParam(initial = 0): MockParam {
  const param: MockParam = {
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
  };
  return param;
}

function createMockAudioEnv() {
  const oscillators: Array<{
    type: OscillatorType;
    frequency: MockParam;
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const bufferSources: Array<{
    buffer: unknown;
    loop: boolean;
    playbackRate: MockParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];
  const gains: Array<{
    gain: MockParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    connections: unknown[];
  }> = [];
  const filters: Array<{
    type: BiquadFilterType;
    frequency: MockParam;
    Q: MockParam;
    connect: ReturnType<typeof vi.fn>;
  }> = [];
  const compressors: Array<{
    threshold: MockParam;
    knee: MockParam;
    ratio: MockParam;
    attack: MockParam;
    release: MockParam;
    connect: ReturnType<typeof vi.fn>;
    connections: unknown[];
  }> = [];

  const mockDestination = { kind: 'destination' } as unknown as AudioDestinationNode;
  let state: AudioContextState = 'running';
  let curTime = 1.5;

  const ctx = {
    get state() {
      return state;
    },
    get currentTime() {
      return curTime;
    },
    sampleRate: 44100,
    destination: mockDestination,
    resume: vi.fn(async () => {
      state = 'running';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
    createGain: vi.fn(() => {
      const connections: unknown[] = [];
      const node = {
        gain: makeParam(1),
        connections,
        connect: vi.fn((dest: unknown) => {
          connections.push(dest);
          return dest;
        }),
        disconnect: vi.fn(),
      };
      gains.push(node);
      return node;
    }),
    createDynamicsCompressor: vi.fn(() => {
      const connections: unknown[] = [];
      const node = {
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
        connections,
        connect: vi.fn((dest: unknown) => {
          connections.push(dest);
          return dest;
        }),
      };
      compressors.push(node);
      return node;
    }),
    createOscillator: vi.fn(() => {
      const node = {
        type: 'sine' as OscillatorType,
        frequency: makeParam(440),
        connect: vi.fn((dest: unknown) => dest),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(node);
      return node;
    }),
    createBufferSource: vi.fn(() => {
      const connections: unknown[] = [];
      const node = {
        buffer: null as unknown,
        loop: false,
        playbackRate: makeParam(1),
        connections,
        connect: vi.fn((dest: unknown) => {
          connections.push(dest);
          return dest;
        }),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
      bufferSources.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => {
      const node = {
        type: 'lowpass' as BiquadFilterType,
        frequency: makeParam(350),
        Q: makeParam(1),
        connect: vi.fn((dest: unknown) => dest),
      };
      filters.push(node);
      return node;
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    })),
    decodeAudioData: vi.fn(async (buf: ArrayBuffer) => {
      // Tag decoded buffer with byteLength and 16-bit marker so tests can distinguish exact WAV files
      const view = new DataView(buf);
      const tag = buf.byteLength >= 48 ? view.getInt16(44, true) : buf.byteLength;
      return {
        duration: 0.25,
        length: 11025,
        numberOfChannels: 1,
        sampleRate: 44100,
        byteLength: buf.byteLength,
        tag,
      };
    }),
  } as unknown as AudioContext;

  return {
    ctx,
    oscillators,
    bufferSources,
    gains,
    filters,
    compressors,
    setState(next: AudioContextState) {
      state = next;
    },
    advanceTime(sec: number) {
      curTime += sec;
    },
  };
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

/** Builds a valid short PCM WAV buffer with a distinct first-sample marker `tagSample`. */
function buildTempWavBytes(tagSample: number, frames = 1024): Uint8Array {
  const dataSize = frames * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(off + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, 44100, true);
  view.setUint32(28, 44100 * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  view.setInt16(44, tagSample, true);
  return new Uint8Array(buf);
}

describe('File-Backed WebAudio Engine, Manifest, Variants, Volumes & Music Crossfade', () => {
  it('41: a refused first resume (finger down on iPhone) is tried again by the next gesture until the sound runs', async () => {
    const mock = createMockAudioEnv();
    let state: AudioContextState = 'suspended';
    let allowed = false;
    Object.defineProperty(mock.ctx, 'state', { get: () => state });
    mock.ctx.resume = vi.fn(async () => {
      if (!allowed) throw new Error('NotAllowedError');
      state = 'running';
    });
    const engine = createAudioEngine({
      createContext: () => mock.ctx,
      storage: createMemoryStorage(),
      fetcher: vi.fn(async () => new Response('', { status: 404 })),
    });
    const handlers = new Map<string, () => void>();
    engine.attachAutoplayUnlock({
      addEventListener: (n: string, fn: () => void) => void handlers.set(n, fn),
      removeEventListener: (n: string) => void handlers.delete(n),
    } as unknown as Window);
    handlers.get('pointerdown')!();
    await Promise.resolve();
    await Promise.resolve();
    expect(state).toBe('suspended');
    allowed = true;
    handlers.get('touchend')!();
    await new Promise((r) => setTimeout(r, 0));
    expect(state).toBe('running');
    expect(handlers.size).toBe(0);
  });

  it('wires master (0.8) -> compressor -> destination, sfx/voice/ui, and music (0.4)', () => {
    const mock = createMockAudioEnv();
    const storage = createMemoryStorage();
    const engine = createAudioEngine({
      createContext: () => mock.ctx,
      storage,
      fetcher: vi.fn(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })),
    });

    expect(engine.isUnlocked()).toBe(false);
    expect(engine.unlock()).toBe(true);
    expect(engine.isUnlocked()).toBe(true);

    const nodes = engine.getNodes()!;
    expect(nodes).not.toBeNull();
    expect(nodes.masterGain.gain.value).toBeCloseTo(DEFAULT_MASTER_GAIN, 4);
    expect(nodes.sfxGain.gain.value).toBeCloseTo(DEFAULT_SFX_GAIN, 4);
    expect(nodes.musicGain.gain.value).toBeCloseTo(DEFAULT_MUSIC_GAIN, 4);
    expect(mock.compressors.length).toBe(1);

    const sfxEntry = mock.gains.find((g) => g === (nodes.sfxGain as unknown));
    const voiceEntry = mock.gains.find((g) => g === (nodes.voiceGain as unknown));
    const uiEntry = mock.gains.find((g) => g === (nodes.uiGain as unknown));
    const musicEntry = mock.gains.find((g) => g === (nodes.musicGain as unknown));
    const masterEntry = mock.gains.find((g) => g === (nodes.masterGain as unknown));
    const compEntry = mock.compressors[0]!;
    // 16u: cries have their own volume, routed straight to master.
    expect(voiceEntry!.connections).toContain(nodes.masterGain);
    expect(uiEntry!.connections).toContain(nodes.sfxGain);
    expect(sfxEntry!.connections).toContain(nodes.masterGain);
    expect(musicEntry!.connections).toContain(nodes.masterGain);
    expect(masterEntry!.connections).toContain(nodes.compressor);
    expect(compEntry.connections).toContain(mock.ctx.destination);

    engine.dispose();
  });

  it('stays silent with zero console errors when files are missing, except kep_window which uses legacy synth cue <= 1 frame', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const mock = createMockAudioEnv();
      const fetcher = vi.fn(async () => new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }));
      const engine = createAudioEngine({
        createContext: () => mock.ctx,
        storage: createMemoryStorage(),
        fetcher,
      });
      engine.unlock();
      await engine.preload();

      for (const id of SFX_IDS) {
        const oscBefore = mock.oscillators.length;
        const bufBefore = mock.bufferSources.length;
        const played = engine.playSfx(id);
        if (id === 'kep_window') {
          expect(played, 'kep_window fallback must play').toBe(true);
          expect(mock.oscillators.length - oscBefore).toBeGreaterThan(0);
        } else {
          expect(played, `missing file for ${id} must stay silent`).toBe(false);
          expect(mock.oscillators.length - oscBefore).toBe(0);
          expect(mock.bufferSources.length - bufBefore).toBe(0);
        }
      }

      const status = engine.getStatus();
      expect(status.lastKepWindowLatencyMs).not.toBeNull();
      expect(status.lastKepWindowLatencyMs!).toBeLessThanOrEqual(16.67);

      expect(errSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      engine.dispose();
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('loads manifest from real temp directory with temp WAV files, plays exact file, avoids back-to-back variant repeats, and applies volumes.json overrides', async () => {
    const { fs, os, path, pluginMod } = await loadNodeHelpers();
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hkgh-audio-test-'));
    try {
      const sfxDir = path.join(tmpRoot, 'audio', 'sfx');
      const musicDir = path.join(tmpRoot, 'audio', 'music');
      fs.mkdirSync(sfxDir, { recursive: true });
      fs.mkdirSync(musicDir, { recursive: true });

      // Write temp WAV files with unique tag sample identifiers
      fs.writeFileSync(path.join(sfxDir, 'kep.wav'), buildTempWavBytes(101));
      fs.writeFileSync(path.join(sfxDir, 'kep_window.wav'), buildTempWavBytes(102));
      fs.writeFileSync(path.join(sfxDir, 'hit_1.wav'), buildTempWavBytes(201));
      fs.writeFileSync(path.join(sfxDir, 'hit_2.wav'), buildTempWavBytes(202));
      fs.writeFileSync(path.join(sfxDir, 'hit_3.wav'), buildTempWavBytes(203));
      fs.writeFileSync(path.join(sfxDir, 'ui_click.ogg'), buildTempWavBytes(301));
      fs.writeFileSync(path.join(sfxDir, 'volumes.json'), JSON.stringify({ hit: 0.37, kep: 1.15 }));
      fs.writeFileSync(path.join(musicDir, 'bgm_menu.wav'), buildTempWavBytes(401));
      fs.writeFileSync(path.join(musicDir, 'victory.wav'), buildTempWavBytes(402));

      // Scan using the actual Vite manifest helper
      const manifest = pluginMod.scanPublicAudioManifest(tmpRoot);

      expect(manifest.hasVolumes).toBe(true);
      expect(manifest.sfx.kep).toEqual(['/audio/sfx/kep.wav']);
      expect(manifest.sfx.kep_window).toEqual(['/audio/sfx/kep_window.wav']);
      expect(manifest.sfx.hit).toEqual([
        '/audio/sfx/hit_1.wav',
        '/audio/sfx/hit_2.wav',
        '/audio/sfx/hit_3.wav',
      ]);
      expect(manifest.sfx.ui_click).toEqual(['/audio/sfx/ui_click.ogg']);
      expect(manifest.music.bgm_menu).toBe('/audio/music/bgm_menu.wav');
      expect(manifest.music.victory).toBe('/audio/music/victory.wav');

      const mock = createMockAudioEnv();
      const requestedUrls: string[] = [];
      const fetcher = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === '/audio-manifest.json') {
          return new Response(JSON.stringify(manifest), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        const relPath = url.replace(/^\//, '');
        const fullPath = path.join(tmpRoot, relPath);
        if (!fs.existsSync(fullPath)) {
          return new Response(null, { status: 404 });
        }
        const bytes = fs.readFileSync(fullPath);
        const ct = url.endsWith('.json')
          ? 'application/json'
          : url.endsWith('.wav')
            ? 'audio/wav'
            : 'audio/ogg';
        return new Response(toArrayBuffer(bytes), {
          status: 200,
          headers: { 'content-type': ct },
        });
      });

      const engine = createAudioEngine({
        createContext: () => mock.ctx,
        storage: createMemoryStorage(),
        fetcher,
      });
      engine.unlock();
      await engine.preload();

      // Zero 404 requests: fetcher only requested files listed in the manifest
      expect(requestedUrls.some((u) => u.includes('whoosh'))).toBe(false);
      expect(engine.getStatus().manifestLoaded).toBe(true);
      expect(engine.getStatus().loadedSfxCount).toBe(6);

      // volumes.json overrides gain without touching table defaults for other cues
      expect(engine.getEffectiveSfxGain('hit')).toBeCloseTo(0.37, 4);
      expect(engine.getEffectiveSfxGain('kep')).toBeCloseTo(1.15, 4);
      expect(engine.getEffectiveSfxGain('ui_click')).toBeCloseTo(SFX_TABLE.ui_click.defaultGain, 4);

      // Exact file playback for `kep` & `kep_window` (now file-backed instead of oscillator synth)
      const oscBefore = mock.oscillators.length;
      expect(engine.playSfx('kep')).toBe(true);
      expect(engine.playSfx('kep_window')).toBe(true);
      expect(mock.oscillators.length).toBe(oscBefore);

      const kepSrc = mock.bufferSources[0]!;
      expect((kepSrc.buffer as { tag: number }).tag).toBe(101);
      const kepWinSrc = mock.bufferSources[1]!;
      expect((kepWinSrc.buffer as { tag: number }).tag).toBe(102);

      // Verify per-voice GainNode received `volumes.json` gain (1.15 for `kep`)
      const kepGainNode = mock.gains.find((g) => g.gain.setValueAtTime.mock.calls.some((c) => Math.abs(c[0] - 1.15) < 1e-4));
      expect(kepGainNode).toBeDefined();

      // Random variant selection without immediate repeat across 30 consecutive plays of `hit`
      const hitStartIdx = mock.bufferSources.length;
      for (let i = 0; i < 30; i += 1) {
        mock.advanceTime(0.5); // advance mock clock so polyphony resets cleanly
        expect(engine.playSfx('hit')).toBe(true);
      }
      const hitSources = mock.bufferSources.slice(hitStartIdx);
      const hitTags = hitSources.map((s) => (s.buffer as { tag: number }).tag);
      for (let i = 1; i < hitTags.length; i += 1) {
        expect(hitTags[i], `repeated variant at index ${i}`).not.toBe(hitTags[i - 1]);
      }
      expect(new Set(hitTags).size).toBe(3);

      // Pitch jitter ±3% on `hit`
      const rates = hitSources.map((s) => s.playbackRate.value);
      expect(rates.every((r) => r >= 0.97 && r <= 1.03)).toBe(true);
      expect(new Set(rates).size).toBeGreaterThan(1);

      // Verify volumes.json gain (0.37) was applied on `hit` voice GainNode
      const hitGainNode = mock.gains.find((g) => g.gain.setValueAtTime.mock.calls.some((c) => Math.abs(c[0] - 0.37) < 1e-4));
      expect(hitGainNode).toBeDefined();

      // Polyphony cap: `kep` has maxPolyphony=2 -> firing 4 times simultaneously caps active voices at 2
      mock.advanceTime(1.0);
      for (let i = 0; i < 4; i += 1) {
        engine.playSfx('kep');
      }
      expect(engine.getActiveSfxVoiceCount('kep')).toBeLessThanOrEqual(SFX_TABLE.kep.maxPolyphony);

      // Missing code still stays silent
      expect(engine.playSfx('whiff')).toBe(false);

      engine.dispose();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('does not play any sound when muted and persists mute choice to localStorage', async () => {
    const mock = createMockAudioEnv();
    const storage = createMemoryStorage();
    const manifest = buildAudioManifestFromFiles({
      sfxFiles: ['kep.wav'],
      musicFiles: [],
    });
    const wav = buildTempWavBytes(77);
    const fetcher = vi.fn(async () =>
      new Response(toArrayBuffer(wav), {
        status: 200,
        headers: { 'content-type': 'audio/wav' },
      })
    );

    const engine = createAudioEngine({
      createContext: () => mock.ctx,
      storage,
      initialManifest: manifest,
      fetcher,
    });
    engine.unlock();
    await engine.preload();

    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);
    expect(storage.getItem(MUTE_STORAGE_KEY)).toBe('true');
    expect(engine.getNodes()!.masterGain.gain.value).toBe(0);

    const oscBefore = mock.oscillators.length;
    const bufBefore = mock.bufferSources.length;
    expect(engine.playSfx('kep_window')).toBe(false);
    expect(engine.playSfx('kep')).toBe(false);
    expect(mock.oscillators.length).toBe(oscBefore);
    expect(mock.bufferSources.length).toBe(bufBefore);

    // Restoring from storage in a new engine preserves muted state
    const engine2 = createAudioEngine({
      createContext: () => mock.ctx,
      storage,
      initialManifest: manifest,
      fetcher,
    });
    engine2.unlock();
    await engine2.preload();
    expect(engine2.isMuted()).toBe(true);
    expect(engine2.playSfx('kep')).toBe(false);

    // Toggle back on unmutes & allows playback
    engine2.toggleMuted();
    expect(engine2.isMuted()).toBe(false);
    expect(storage.getItem(MUTE_STORAGE_KEY)).toBe('false');
    expect(engine2.playSfx('kep')).toBe(true);
    expect(mock.bufferSources.length).toBeGreaterThan(bufBefore);

    engine.dispose();
    engine2.dispose();
  });

  it('handles menu/battle loops, one-shot victory/defeat, 1s crossfade, and legacy bgm.mp3 compatibility', async () => {
    const manifest = buildAudioManifestFromFiles({
      sfxFiles: [],
      musicFiles: ['bgm_menu.mp3', 'victory.ogg', 'defeat.wav'],
      legacyBgmFile: 'bgm.mp3',
    });
    expect(manifest.music.bgm_menu).toBe('/audio/music/bgm_menu.mp3');
    expect(manifest.music.bgm_battle).toBe('/audio/bgm.mp3');
    expect(manifest.music.victory).toBe('/audio/music/victory.ogg');
    expect(manifest.music.defeat).toBe('/audio/music/defeat.wav');

    const mock = createMockAudioEnv();
    const trackBytes: Record<string, Uint8Array> = {
      '/audio/music/bgm_menu.mp3': buildTempWavBytes(501),
      '/audio/bgm.mp3': buildTempWavBytes(502),
      '/audio/music/victory.ogg': buildTempWavBytes(503),
      '/audio/music/defeat.wav': buildTempWavBytes(504),
    };
    const engine = createAudioEngine({
      createContext: () => mock.ctx,
      storage: createMemoryStorage(),
      initialManifest: manifest,
      fetcher: vi.fn(async (input: RequestInfo | URL) => {
        const bytes = trackBytes[String(input)];
        if (!bytes) return new Response(null, { status: 404 });
        return new Response(toArrayBuffer(bytes), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      }),
    });
    engine.unlock();
    await engine.preload();

    // Start menu music (loops)
    expect(await engine.playMusic('bgm_menu', 1.0)).toBe(true);
    expect(engine.getMusicPlayer().getCurrentTrack()).toBe('bgm_menu');
    const menuSrc = mock.bufferSources[mock.bufferSources.length - 1]!;
    expect(menuSrc.loop).toBe(true);

    // Calling bgm_menu again (Title -> Select) keeps current source running without restarting
    const srcCountBeforeSelect = mock.bufferSources.length;
    await engine.playMusic('bgm_menu', 1.0);
    expect(mock.bufferSources.length).toBe(srcCountBeforeSelect);

    // Transition to battle (legacy bgm.mp3) with 1s fade
    expect(await engine.playMusic('bgm_battle', 1.0)).toBe(true);
    expect(engine.getMusicPlayer().getCurrentTrack()).toBe('bgm_battle');
    const battleSrc = mock.bufferSources[mock.bufferSources.length - 1]!;
    expect(battleSrc.loop).toBe(true);
    expect((battleSrc.buffer as { tag: number }).tag).toBe(502);

    // Transition to victory (one-shot, loop = false)
    expect(await engine.playMusic('victory', 1.0)).toBe(true);
    const victorySrc = mock.bufferSources[mock.bufferSources.length - 1]!;
    expect(victorySrc.loop).toBe(false);

    // Muting stops playback immediately, unmuting resumes loop tracks
    await engine.playMusic('bgm_battle', 0);
    expect(engine.getMusicPlayer().isPlaying()).toBe(true);
    engine.setMuted(true);
    expect(engine.getMusicPlayer().isPlaying()).toBe(false);
    engine.setMuted(false);
    await Promise.resolve();
    expect(engine.getMusicPlayer().isPlaying()).toBe(true);

    engine.dispose();
  });

  it('builds dist/audio-manifest.json asset via Vite plugin hooks', async () => {
    const { fs, os, path, pluginMod } = await loadNodeHelpers();
    const plugin = pluginMod.audioManifestPlugin();
    const tmpPub = fs.mkdtempSync(path.join(os.tmpdir(), 'hkgh-vite-plugin-'));
    try {
      fs.mkdirSync(path.join(tmpPub, 'audio', 'sfx'), { recursive: true });
      fs.mkdirSync(path.join(tmpPub, 'audio', 'music'), { recursive: true });
      fs.writeFileSync(path.join(tmpPub, 'audio', 'sfx', 'slam.mp3'), buildTempWavBytes(1));

      plugin.configResolved({ publicDir: tmpPub });
      const emitted: Array<{ fileName: string; source: string }> = [];
      plugin.generateBundle.call({
        emitFile(asset: { fileName: string; source: string }) {
          emitted.push(asset);
        },
      });
      expect(emitted.length).toBe(1);
      expect(emitted[0]!.fileName).toBe('audio-manifest.json');
      const parsed = JSON.parse(emitted[0]!.source);
      expect(parsed.sfx.slam).toEqual(['/audio/sfx/slam.mp3']);
    } finally {
      fs.rmSync(tmpPub, { recursive: true, force: true });
    }
  });

  it('toggle button UI syncs click and M hotkey when DOM is present', () => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    const mock = createMockAudioEnv();
    const engine = createAudioEngine({
      createContext: () => mock.ctx,
      storage: createMemoryStorage(),
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ui = createAudioToggleButton(host, engine);

    expect(ui.button.dataset.muted).toBe('false');
    ui.button.click();
    expect(engine.isMuted()).toBe(true);
    expect(ui.button.dataset.muted).toBe('true');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }));
    expect(engine.isMuted()).toBe(false);
    expect(ui.button.dataset.muted).toBe('false');

    ui.dispose();
    host.remove();
    engine.dispose();
  });
});

// Unused import guard check
export type { SfxId };
