import { setLocale, type Locale } from '../i18n';
import type { RenderQuality } from '../render';

export const SETTINGS_STORAGE_KEY = 'hkghpvp.settings.v1';

export interface GameSettings {
  readonly masterVolume: number;
  readonly sfxVolume: number;
  /** 16u: character cries (voice bus), separate from hit effects. */
  readonly voiceVolume: number;
  readonly musicVolume: number;
  readonly showDamageNumbers: boolean;
  readonly quality: RenderQuality;
  readonly locale: Locale;
}

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 1.0,
  sfxVolume: 1.0,
  voiceVolume: 1.0,
  musicVolume: 1.0,
  showDamageNumbers: true,
  quality: 'high',
  locale: 'vi',
};

export type SettingsListener = (settings: GameSettings) => void;

export interface SettingsStore {
  get(): GameSettings;
  update(partial: Partial<GameSettings>): GameSettings;
  subscribe(listener: SettingsListener): () => void;
}

function clamp01(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(1, val));
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeSettings(raw: Partial<GameSettings> | null | undefined): GameSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }
  const quality: RenderQuality =
    raw.quality === 'medium' || raw.quality === 'low' ? raw.quality : 'high';
  const locale: Locale = raw.locale === 'vi' ? 'vi' : 'vi';
  return {
    masterVolume: clamp01(raw.masterVolume, DEFAULT_SETTINGS.masterVolume),
    sfxVolume: clamp01(raw.sfxVolume, DEFAULT_SETTINGS.sfxVolume),
    voiceVolume: clamp01(raw.voiceVolume, DEFAULT_SETTINGS.voiceVolume),
    musicVolume: clamp01(raw.musicVolume, DEFAULT_SETTINGS.musicVolume),
    showDamageNumbers:
      typeof raw.showDamageNumbers === 'boolean'
        ? raw.showDamageNumbers
        : DEFAULT_SETTINGS.showDamageNumbers,
    quality,
    locale,
  };
}

export function loadSettings(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage()
): GameSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return sanitizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  settings: GameSettings,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

/**
 * Creates a reactive settings store backed by `localStorage` and synchronized with i18n locale.
 */
export function createSettingsStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultStorage()
): SettingsStore {
  let current = loadSettings(storage);
  setLocale(current.locale);
  const listeners = new Set<SettingsListener>();

  return {
    get(): GameSettings {
      return current;
    },
    update(partial: Partial<GameSettings>): GameSettings {
      current = sanitizeSettings({ ...current, ...partial });
      setLocale(current.locale);
      saveSettings(current, storage);
      for (const fn of listeners) {
        fn(current);
      }
      return current;
    },
    subscribe(listener: SettingsListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
