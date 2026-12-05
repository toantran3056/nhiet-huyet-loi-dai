export const SFX_IDS = [
  'whoosh_light',
  'whoosh_heavy',
  'dash',
  'hit',
  'hit_crit',
  'kep_window',
  'kep',
  'whiff',
  'kep_lost',
  'kep_release',
  'slam',
  'jump',
  'land',
  'footstep',
  'potion',
  'hurt_voice',
  'attack_voice',
  'death_voice',
  'ko',
  'countdown',
  'fight',
  'round_win',
  'round_lose',
  'ui_click',
  'ui_hover',
  'fx_fire',
  'fx_lightning',
  'fx_whirlwind',
] as const;

export type SfxId = (typeof SFX_IDS)[number];

/** Kept as an alias so existing imports remain readable. */
export type SfxKind = SfxId;

export type SfxBus = 'sfx' | 'voice' | 'ui';

export interface SfxTableEntry {
  readonly id: SfxId;
  readonly bus: SfxBus;
  readonly defaultGain: number;
  readonly priority: number;
  readonly maxPolyphony: number;
  readonly pitchJitter: boolean;
}

const SFX_ID_SET: ReadonlySet<string> = new Set<string>(SFX_IDS);

export function isValidSfxId(value: string): value is SfxId {
  return SFX_ID_SET.has(value);
}

/**
 * Master configuration table for every game sound effect:
 * bus routing, default gain, voice-stealing priority, max polyphony, and ±3% pitch randomization.
 */
export const SFX_TABLE: Readonly<Record<SfxId, SfxTableEntry>> = {
  whoosh_light: {
    id: 'whoosh_light',
    bus: 'sfx',
    defaultGain: 0.65,
    priority: 50,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  whoosh_heavy: {
    id: 'whoosh_heavy',
    bus: 'sfx',
    defaultGain: 0.8,
    priority: 65,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  dash: {
    id: 'dash',
    bus: 'sfx',
    defaultGain: 0.72,
    priority: 60,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  hit: {
    id: 'hit',
    bus: 'sfx',
    defaultGain: 0.78,
    priority: 70,
    maxPolyphony: 4,
    pitchJitter: true,
  },
  hit_crit: {
    id: 'hit_crit',
    bus: 'sfx',
    defaultGain: 0.95,
    priority: 90,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  kep_window: {
    id: 'kep_window',
    bus: 'sfx',
    defaultGain: 0.9,
    priority: 100,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  kep: {
    id: 'kep',
    bus: 'sfx',
    defaultGain: 0.9,
    priority: 95,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  whiff: {
    id: 'whiff',
    bus: 'sfx',
    defaultGain: 0.8,
    priority: 85,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  kep_lost: {
    id: 'kep_lost',
    bus: 'sfx',
    defaultGain: 0.75,
    priority: 85,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  kep_release: {
    id: 'kep_release',
    bus: 'sfx',
    defaultGain: 1.0,
    priority: 100,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  slam: {
    id: 'slam',
    bus: 'sfx',
    defaultGain: 0.95,
    priority: 90,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  jump: {
    id: 'jump',
    bus: 'sfx',
    defaultGain: 0.65,
    priority: 50,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  land: {
    id: 'land',
    bus: 'sfx',
    defaultGain: 0.7,
    priority: 55,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  footstep: {
    id: 'footstep',
    bus: 'sfx',
    defaultGain: 0.42,
    priority: 20,
    maxPolyphony: 4,
    pitchJitter: true,
  },
  potion: {
    id: 'potion',
    bus: 'sfx',
    defaultGain: 0.8,
    priority: 75,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  hurt_voice: {
    id: 'hurt_voice',
    bus: 'voice',
    defaultGain: 0.82,
    priority: 75,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  attack_voice: {
    id: 'attack_voice',
    bus: 'voice',
    defaultGain: 0.85,
    priority: 80,
    maxPolyphony: 2,
    pitchJitter: true,
  },
  death_voice: {
    id: 'death_voice',
    bus: 'voice',
    defaultGain: 0.92,
    priority: 95,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  ko: {
    id: 'ko',
    bus: 'sfx',
    defaultGain: 0.95,
    priority: 100,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  countdown: {
    id: 'countdown',
    bus: 'ui',
    defaultGain: 0.85,
    priority: 95,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  fight: {
    id: 'fight',
    bus: 'ui',
    defaultGain: 0.95,
    priority: 100,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  round_win: {
    id: 'round_win',
    bus: 'ui',
    defaultGain: 0.9,
    priority: 95,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  round_lose: {
    id: 'round_lose',
    bus: 'ui',
    defaultGain: 0.9,
    priority: 95,
    maxPolyphony: 1,
    pitchJitter: false,
  },
  ui_click: {
    id: 'ui_click',
    bus: 'ui',
    defaultGain: 0.6,
    priority: 80,
    maxPolyphony: 3,
    pitchJitter: false,
  },
  ui_hover: {
    id: 'ui_hover',
    bus: 'ui',
    defaultGain: 0.35,
    priority: 30,
    maxPolyphony: 2,
    pitchJitter: false,
  },
  fx_fire: {
    id: 'fx_fire',
    bus: 'sfx',
    defaultGain: 0.28,
    priority: 60,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  fx_lightning: {
    id: 'fx_lightning',
    bus: 'sfx',
    defaultGain: 0.8,
    priority: 65,
    maxPolyphony: 3,
    pitchJitter: true,
  },
  fx_whirlwind: {
    id: 'fx_whirlwind',
    bus: 'sfx',
    defaultGain: 0.75,
    priority: 60,
    maxPolyphony: 2,
    pitchJitter: true,
  },
};

export type SfxVolumeOverrides = Partial<Record<SfxId, number>>;

/**
 * Validates and clamps optional user volume overrides loaded from `public/audio/sfx/volumes.json`.
 */
export function parseVolumesOverride(raw: unknown): SfxVolumeOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: SfxVolumeOverrides = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidSfxId(key)) continue;
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    out[key] = Math.max(0, Math.min(2, val));
  }
  return out;
}
