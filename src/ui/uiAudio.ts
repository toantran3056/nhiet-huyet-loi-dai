import {
  DEFAULT_MASTER_GAIN,
  DEFAULT_MUSIC_GAIN,
  DEFAULT_SFX_GAIN,
  DEFAULT_VOICE_GAIN,
  type AudioEngineHandle,
} from '../audio';
import type { SettingsStore } from '../game/settings';

export interface UiAudioController {
  unlockAndSync(): void;
  syncVolumes(): void;
  playClick(): void;
  playHover(): void;
  playCountdownStep(isFight: boolean): void;
  dispose(): void;
}

/**
 * Helper attaching `ui_hover` playback on `mouseenter` for interactive UI controls,
 * skipping disabled elements and cleanly returning an unsubscribe callback.
 */
export function bindUiHoverAudio(
  el: {
    addEventListener(type: string, fn: () => void): void;
    removeEventListener(type: string, fn: () => void): void;
    disabled?: boolean;
    getAttribute?(name: string): string | null;
  },
  uiAudio: UiAudioController
): () => void {
  const onHover = (): void => {
    if (el.disabled) return;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true') {
      return;
    }
    uiAudio.playHover();
  };
  el.addEventListener('mouseenter', onHover);
  return () => {
    el.removeEventListener('mouseenter', onHover);
  };
}

/**
 * Connects `SettingsStore` master/sfx/music sliders directly to the WebAudio bus nodes
 * and dispatches file-backed `ui_click`, `ui_hover`, `countdown`, and `fight` SFX cues.
 */
export function createUiAudioController(
  engine: AudioEngineHandle,
  settingsStore: SettingsStore
): UiAudioController {
  const syncVolumes = (): void => {
    const nodes = engine.getNodes();
    if (!nodes) return;

    const settings = settingsStore.get();
    const muted = engine.isMuted();
    const masterVal = muted ? 0 : settings.masterVolume * DEFAULT_MASTER_GAIN;
    const sfxVal = settings.sfxVolume * DEFAULT_SFX_GAIN;
    const voiceVal = settings.voiceVolume * DEFAULT_VOICE_GAIN;
    const musicVal = settings.musicVolume * DEFAULT_MUSIC_GAIN;

    try {
      const now = nodes.ctx.currentTime;
      nodes.masterGain.gain.setValueAtTime(masterVal, now);
      nodes.sfxGain.gain.setValueAtTime(sfxVal, now);
      nodes.voiceGain.gain.setValueAtTime(voiceVal, now);
      nodes.musicGain.gain.setValueAtTime(musicVal, now);
    } catch {
      nodes.masterGain.gain.value = masterVal;
      nodes.sfxGain.gain.value = sfxVal;
      nodes.voiceGain.gain.value = voiceVal;
      nodes.musicGain.gain.value = musicVal;
    }
  };

  const unlockAndSync = (): void => {
    engine.unlock();
    syncVolumes();
  };

  const playClick = (): void => {
    unlockAndSync();
    if (engine.isMuted()) return;
    engine.playSfx('ui_click');
  };

  const playHover = (): void => {
    if (engine.isMuted() || !engine.isUnlocked()) return;
    syncVolumes();
    engine.playSfx('ui_hover');
  };

  const playCountdownStep = (isFight: boolean): void => {
    if (engine.isMuted()) return;
    syncVolumes();
    engine.playSfx(isFight ? 'fight' : 'countdown');
  };

  const unsubEngine = engine.subscribe(() => {
    syncVolumes();
  });
  const unsubSettings = settingsStore.subscribe(() => {
    syncVolumes();
  });

  const onFirstGesture = (): void => {
    syncVolumes();
  };
  const gestureEvents = ['pointerdown', 'keydown', 'touchstart', 'mousedown'] as const;
  if (typeof window !== 'undefined') {
    for (const evName of gestureEvents) {
      window.addEventListener(evName, onFirstGesture, { passive: true });
    }
  }

  return {
    unlockAndSync,
    syncVolumes,
    playClick,
    playHover,
    playCountdownStep,
    dispose(): void {
      unsubEngine();
      unsubSettings();
      if (typeof window !== 'undefined') {
        for (const evName of gestureEvents) {
          window.removeEventListener(evName, onFirstGesture);
        }
      }
    },
  };
}
