import { isValidSfxId, parseVolumesOverride, type SfxId, type SfxVolumeOverrides } from './sfxTable';

export const AUDIO_MANIFEST_URL = '/audio-manifest.json';
export const SFX_VOLUMES_URL = '/audio/sfx/volumes.json';

export const MUSIC_TRACK_IDS = ['bgm_menu', 'bgm_battle', 'victory', 'defeat'] as const;
export type MusicTrackId = (typeof MUSIC_TRACK_IDS)[number];

const MUSIC_TRACK_SET: ReadonlySet<string> = new Set<string>(MUSIC_TRACK_IDS);
const SUPPORTED_AUDIO_EXTS = ['.mp3', '.ogg', '.wav'] as const;
const EXT_PRIORITY: Readonly<Record<string, number>> = {
  '.mp3': 0,
  '.ogg': 1,
  '.wav': 2,
};

export interface AudioManifest {
  readonly version: 1;
  readonly sfx: Readonly<Partial<Record<SfxId, readonly string[]>>>;
  readonly music: Readonly<Partial<Record<MusicTrackId, string>>>;
  readonly hasVolumes: boolean;
}

export const EMPTY_AUDIO_MANIFEST: AudioManifest = {
  version: 1,
  sfx: {},
  music: {},
  hasVolumes: false,
};

function getAudioExt(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = filename.slice(dot).toLowerCase();
  return (SUPPORTED_AUDIO_EXTS as readonly string[]).includes(ext) ? ext : null;
}

/**
 * Matches `<code >.<ext>` or `<code>_<1..8>.<ext>` against `SFX_IDS`.
 */
export function parseSfxFilename(
  filename: string
): { readonly id: SfxId; readonly variantOrder: number; readonly extPriority: number } | null {
  const ext = getAudioExt(filename);
  if (!ext) return null;
  const stem = filename.slice(0, filename.length - ext.length);
  const extPriority = EXT_PRIORITY[ext] ?? 9;

  if (isValidSfxId(stem)) {
    return { id: stem, variantOrder: 0, extPriority };
  }

  const m = stem.match(/^(.+)_([1-8])$/);
  if (m) {
    const base = m[1]!;
    const idx = Number(m[2]!);
    if (isValidSfxId(base)) {
      return { id: base, variantOrder: idx, extPriority };
    }
  }
  return null;
}

export interface ManifestInput {
  readonly sfxFiles: readonly string[];
  readonly musicFiles: readonly string[];
  readonly legacyBgmFile?: string | null;
}

/**
 * Builds a deterministic `AudioManifest` from filenames inside `public/audio/sfx/`,
 * `public/audio/music/`, and optional legacy `public/audio/bgm.mp3`.
 */
export function buildAudioManifestFromFiles(input: ManifestInput): AudioManifest {
  const sfxBuckets = new Map<
    SfxId,
    Array<{ filename: string; variantOrder: number; extPriority: number }>
  >();
  let hasVolumes = false;

  for (const rawName of input.sfxFiles) {
    const filename = rawName.trim();
    if (!filename) continue;
    if (filename.toLowerCase() === 'volumes.json') {
      hasVolumes = true;
      continue;
    }
    const parsed = parseSfxFilename(filename);
    if (!parsed) continue;
    let list = sfxBuckets.get(parsed.id);
    if (!list) {
      list = [];
      sfxBuckets.set(parsed.id, list);
    }
    list.push({
      filename,
      variantOrder: parsed.variantOrder,
      extPriority: parsed.extPriority,
    });
  }

  const sfx: Partial<Record<SfxId, readonly string[]>> = {};
  for (const [id, list] of sfxBuckets.entries()) {
    list.sort((a, b) => {
      if (a.variantOrder !== b.variantOrder) return a.variantOrder - b.variantOrder;
      if (a.extPriority !== b.extPriority) return a.extPriority - b.extPriority;
      return a.filename.localeCompare(b.filename);
    });
    sfx[id] = list.map((item) => `/audio/sfx/${item.filename}`);
  }

  const musicCandidates = new Map<MusicTrackId, { filename: string; extPriority: number }>();
  for (const rawName of input.musicFiles) {
    const filename = rawName.trim();
    const ext = getAudioExt(filename);
    if (!ext) continue;
    const stem = filename.slice(0, filename.length - ext.length);
    if (!MUSIC_TRACK_SET.has(stem)) continue;
    const trackId = stem as MusicTrackId;
    const prio = EXT_PRIORITY[ext] ?? 9;
    const existing = musicCandidates.get(trackId);
    if (!existing || prio < existing.extPriority || (prio === existing.extPriority && filename < existing.filename)) {
      musicCandidates.set(trackId, { filename, extPriority: prio });
    }
  }

  const music: Partial<Record<MusicTrackId, string>> = {};
  for (const [trackId, info] of musicCandidates.entries()) {
    music[trackId] = `/audio/music/${info.filename}`;
  }
  if (!music.bgm_battle && input.legacyBgmFile) {
    music.bgm_battle = input.legacyBgmFile.startsWith('/')
      ? input.legacyBgmFile
      : `/audio/${input.legacyBgmFile}`;
  }

  return {
    version: 1,
    sfx,
    music,
    hasVolumes,
  };
}

export function sanitizeAudioManifest(raw: unknown): AudioManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return EMPTY_AUDIO_MANIFEST;
  }
  const obj = raw as Record<string, unknown>;
  const sfxOut: Partial<Record<SfxId, readonly string[]>> = {};
  if (obj.sfx && typeof obj.sfx === 'object' && !Array.isArray(obj.sfx)) {
    for (const [key, val] of Object.entries(obj.sfx as Record<string, unknown>)) {
      if (!isValidSfxId(key) || !Array.isArray(val)) continue;
      const urls = val.filter((u): u is string => typeof u === 'string' && u.length > 0);
      if (urls.length > 0) {
        sfxOut[key] = urls;
      }
    }
  }

  const musicOut: Partial<Record<MusicTrackId, string>> = {};
  if (obj.music && typeof obj.music === 'object' && !Array.isArray(obj.music)) {
    for (const [key, val] of Object.entries(obj.music as Record<string, unknown>)) {
      if (!MUSIC_TRACK_SET.has(key) || typeof val !== 'string' || val.length === 0) continue;
      musicOut[key as MusicTrackId] = val;
    }
  }

  return {
    version: 1,
    sfx: sfxOut,
    music: musicOut,
    hasVolumes: obj.hasVolumes === true,
  };
}

export async function fetchAudioManifest(
  fetcher: typeof fetch | undefined,
  url: string = AUDIO_MANIFEST_URL
): Promise<AudioManifest> {
  if (!fetcher) return EMPTY_AUDIO_MANIFEST;
  try {
    const resp = await fetcher(url);
    if (!resp || !resp.ok) return EMPTY_AUDIO_MANIFEST;
    const ct = resp.headers?.get?.('content-type')?.toLowerCase() ?? '';
    if (ct.includes('text/html')) return EMPTY_AUDIO_MANIFEST;
    const text = await resp.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) return EMPTY_AUDIO_MANIFEST;
    return sanitizeAudioManifest(JSON.parse(trimmed));
  } catch {
    return EMPTY_AUDIO_MANIFEST;
  }
}

export async function fetchVolumesOverrides(
  fetcher: typeof fetch | undefined,
  url: string = SFX_VOLUMES_URL
): Promise<SfxVolumeOverrides> {
  if (!fetcher) return {};
  try {
    const resp = await fetcher(url);
    if (!resp || !resp.ok) return {};
    const ct = resp.headers?.get?.('content-type')?.toLowerCase() ?? '';
    if (ct.includes('text/html')) return {};
    const text = await resp.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) return {};
    return parseVolumesOverride(JSON.parse(trimmed));
  } catch {
    return {};
  }
}
