import { vi } from './vi';

export type Locale = 'vi';
export type I18nParams = Record<string, string | number>;

export interface LocaleOption {
  readonly code: Locale;
  readonly labelKey: string;
}

export const SUPPORTED_LOCALES: readonly LocaleOption[] = [
  { code: 'vi', labelKey: 'settings.langVi' },
];

const locales: Record<string, Record<string, string>> = {
  vi,
};

let currentLocale: Locale = 'vi';

/**
 * Registers an additional locale dictionary at runtime for future multi-language support.
 */
export function registerLocale(code: string, dict: Record<string, string>): void {
  locales[code] = dict;
}

export function setLocale(locale: Locale | (string & {})): void {
  if (Object.prototype.hasOwnProperty.call(locales, locale)) {
    currentLocale = locale as Locale;
  }
}

export function getLocale(): Locale {
  return currentLocale;
}

export function t(key: string, params?: I18nParams): string {
  const dict = locales[currentLocale];
  const template = dict?.[key];
  if (template === undefined) {
    return key;
  }
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      const value = params[name];
      return value !== undefined ? String(value) : match;
    }
    return match;
  });
}

/**
 * 24b: display name of a sim proc id (`proc.<id>`), or '' when the locale has none, so callers can skip the floating
 * text instead of showing the raw key.
 */
export function tProc(procId: string): string {
  const key = `proc.${procId}`;
  return locales[currentLocale]?.[key] !== undefined ? t(key) : '';
}

/**
 * 16r: balance-aware lookup. For 'v2' tries `prefix.v2.rest` first (e.g. `charinfo.v2.cungThu.pass`,
 * `skilldesc.v2.thanChuong`) and falls back to the plain key, so only changed lines need a v2 entry.
 */
export function tBalance(key: string, balance: 'v1' | 'v2' | undefined, params?: I18nParams): string {
  if (balance === 'v2') {
    const dot = key.indexOf('.');
    if (dot > 0) {
      const v2Key = `${key.slice(0, dot)}.v2${key.slice(dot)}`;
      if (locales[currentLocale]?.[v2Key] !== undefined) return t(v2Key, params);
    }
  }
  return t(key, params);
}

/** 23a: like `tBalance`, but in Tam Lộ a `<prefix>.tamLo.<rest>` key (when present) wins over the balance key. */
export function tMode(key: string, balance: 'v1' | 'v2' | undefined, mode: string | undefined, params?: I18nParams): string {
  if (mode === 'tamLo') {
    const dot = key.indexOf('.');
    if (dot > 0) {
      const modeKey = `${key.slice(0, dot)}.tamLo${key.slice(dot)}`;
      if (locales[currentLocale]?.[modeKey] !== undefined) return t(modeKey, params);
    }
  }
  return tBalance(key, balance, params);
}

/**
 * Formats a unified i18n display name for the opponent used identically across overhead nametags and HUD.
 */
export function formatOpponentDisplayName(
  opponentVariant: 'azure' | 'crimson',
  opponentKind: 'ai' | 'dummy' = 'ai',
  aiDifficulty: 'easy' | 'normal' | 'hard' = 'normal'
): string {
  if (opponentKind === 'dummy') {
    return t('hud.dummy');
  }
  const fighterLabel = t(
    opponentVariant === 'azure' ? 'hud.fighterAzure' : 'hud.fighterCrimson'
  );
  const diffKey =
    aiDifficulty === 'easy'
      ? 'select.diffEasy'
      : aiDifficulty === 'hard'
        ? 'select.diffHard'
        : 'select.diffNormal';
  return t('hud.opponentAi', {
    fighter: fighterLabel,
    difficulty: t(diffKey),
  });
}

/**
 * Formats an i18n display name for a numbered AI bot in team mode (e.g., "Máy Đỏ 2 (Khó)").
 */
export function formatTeamBotDisplayName(
  aiDifficulty: 'easy' | 'normal' | 'hard',
  slotNumber: number,
  teamId: 0 | 1
): string {
  const diffKey =
    aiDifficulty === 'easy'
      ? 'select.diffEasy'
      : aiDifficulty === 'hard'
        ? 'select.diffHard'
        : 'select.diffNormal';
  return t('hud.teamAiName', {
    team: t(teamId === 0 ? 'hud.teamAiBlue' : 'hud.teamAiRed'),
    difficulty: t(diffKey),
    num: slotNumber,
  });
}
