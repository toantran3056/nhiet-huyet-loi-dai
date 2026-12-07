/** "Hiệu ứng phụ" (secondary effects) toggle: default on, persisted in localStorage, readable from render code. */
export const SECONDARY_FX_STORAGE_KEY = 'hkghpvp.secondaryFx.v1';

type Listener = (enabled: boolean) => void;

const listeners = new Set<Listener>();
let cached: boolean | null = null;

function load(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    return localStorage.getItem(SECONDARY_FX_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function getSecondaryFxEnabled(): boolean {
  if (cached === null) cached = load();
  return cached;
}

export function setSecondaryFxEnabled(on: boolean): void {
  if (cached === on) return;
  cached = on;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SECONDARY_FX_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // storage unavailable: keep the in-memory value
  }
  for (const cb of [...listeners]) cb(on);
}

/** Subscribe to changes; returns the unsubscribe function. */
export function onSecondaryFxChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** "Chỉ số mạng/FPS" corner readout toggle: default off, persisted, also flipped in-match with the ` key. */
export const STATS_OVERLAY_STORAGE_KEY = 'hkghpvp.statsOverlay.v1';
const statsListeners = new Set<Listener>();
let statsCached: boolean | null = null;

export function getStatsOverlayEnabled(): boolean {
  if (statsCached === null) {
    try {
      statsCached = typeof localStorage !== 'undefined' && localStorage.getItem(STATS_OVERLAY_STORAGE_KEY) === '1';
    } catch {
      statsCached = false;
    }
  }
  return statsCached;
}

export function setStatsOverlayEnabled(on: boolean): void {
  if (statsCached === on) return;
  statsCached = on;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STATS_OVERLAY_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // storage unavailable: keep the in-memory value
  }
  for (const cb of [...statsListeners]) cb(on);
}

export function onStatsOverlayChange(cb: Listener): () => void {
  statsListeners.add(cb);
  return () => {
    statsListeners.delete(cb);
  };
}

/** "Độ đậm hiệu ứng" (3D skill VFX intensity, 0.2..1.0): default 0.5, persisted in localStorage. */
export const VFX_INTENSITY_STORAGE_KEY = 'hkghpvp.vfxIntensity.v1';
export const DEFAULT_VFX_INTENSITY = 0.5;
export const MIN_VFX_INTENSITY = 0.2;
export const MAX_VFX_INTENSITY = 1.0;

type IntensityListener = (intensity: number) => void;
const intensityListeners = new Set<IntensityListener>();
let intensityInMemory = DEFAULT_VFX_INTENSITY;
let intensityStorageFailed = false;

export function clampVfxIntensity(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return DEFAULT_VFX_INTENSITY;
  return Math.max(MIN_VFX_INTENSITY, Math.min(MAX_VFX_INTENSITY, val));
}

function getDefaultVfxStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadVfxIntensity(
  storage: Pick<Storage, 'getItem'> | null = getDefaultVfxStorage()
): number {
  if (!storage) return DEFAULT_VFX_INTENSITY;
  try {
    const raw = storage.getItem(VFX_INTENSITY_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return DEFAULT_VFX_INTENSITY;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_VFX_INTENSITY;
    return clampVfxIntensity(parsed);
  } catch {
    return DEFAULT_VFX_INTENSITY;
  }
}

export function saveVfxIntensity(
  value: number,
  storage: Pick<Storage, 'setItem'> | null = getDefaultVfxStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(VFX_INTENSITY_STORAGE_KEY, String(clampVfxIntensity(value)));
    return true;
  } catch {
    return false;
  }
}

export function getVfxIntensity(): number {
  if (intensityStorageFailed) return intensityInMemory;
  const st = getDefaultVfxStorage();
  if (!st) return intensityInMemory;
  try {
    const raw = st.getItem(VFX_INTENSITY_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return DEFAULT_VFX_INTENSITY;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_VFX_INTENSITY;
    const clamped = clampVfxIntensity(parsed);
    intensityInMemory = clamped;
    return clamped;
  } catch {
    return intensityInMemory;
  }
}

export function setVfxIntensity(
  value: number,
  storage: Pick<Storage, 'setItem'> | null = getDefaultVfxStorage()
): number {
  const next = clampVfxIntensity(value);
  intensityInMemory = next;
  intensityStorageFailed = storage !== null && !saveVfxIntensity(next, storage);
  for (const cb of [...intensityListeners]) cb(next);
  return next;
}

export function onVfxIntensityChange(cb: IntensityListener): () => void {
  intensityListeners.add(cb);
  return () => {
    intensityListeners.delete(cb);
  };
}
