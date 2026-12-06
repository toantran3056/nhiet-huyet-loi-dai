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
