import {
  createAudioEngine,
  type AudioEngineHandle,
  type AudioEngineStatus,
} from './engine';
import type { SfxKind } from './sfx';

export {
  DEFAULT_MASTER_GAIN,
  DEFAULT_MUSIC_GAIN,
  DEFAULT_SFX_GAIN,
  DEFAULT_VOICE_GAIN,
  MUTE_STORAGE_KEY,
  createAudioEngine,
  type AudioBusNodes,
  type AudioEngineHandle,
  type AudioEngineOptions,
  type AudioEngineStatus,
} from './engine';
export {
  AUDIO_MANIFEST_URL,
  EMPTY_AUDIO_MANIFEST,
  MUSIC_TRACK_IDS,
  SFX_VOLUMES_URL,
  buildAudioManifestFromFiles,
  fetchAudioManifest,
  fetchVolumesOverrides,
  parseSfxFilename,
  sanitizeAudioManifest,
  type AudioManifest,
  type ManifestInput,
  type MusicTrackId,
} from './manifest';
export {
  DEFAULT_BGM_URL,
  DEFAULT_MUSIC_FADE_SECONDS,
  createMusicPlayer,
  type MusicPlayerHandle,
  type MusicPlayerOptions,
} from './music';
export {
  SFX_IDS,
  SFX_TABLE,
  createAudioRng,
  createSfxPlayer,
  pickVariantIndex,
  type SfxBus,
  type SfxBusTargets,
  type SfxId,
  type SfxKind,
  type SfxPlayerHandle,
  type SfxPlayerOptions,
  type SfxTableEntry,
  type SfxVolumeOverrides,
} from './sfx';
export { isValidSfxId, parseVolumesOverride } from './sfxTable';
export { synthesizeKepWindowCue, synthesizeLegacySfx, type LegacySfxKind } from './legacySynth';
export { createAudioToggleButton, type AudioToggleUiHandle } from './ui';

let sharedAudioEngine: AudioEngineHandle | null = null;

/**
 * Returns the shared application `AudioEngineHandle` (creating it lazily if needed).
 */
export function getSharedAudioEngine(): AudioEngineHandle {
  if (!sharedAudioEngine) {
    sharedAudioEngine = createAudioEngine();
  }
  return sharedAudioEngine;
}

/**
 * Overrides the shared audio engine (used for testing or isolated mount lifecycles).
 */
export function setSharedAudioEngine(engine: AudioEngineHandle | null): void {
  sharedAudioEngine = engine;
}

export function getAudioStatus(): AudioEngineStatus {
  return getSharedAudioEngine().getStatus();
}

export function playSfx(kind: SfxKind): boolean {
  return getSharedAudioEngine().playSfx(kind);
}
