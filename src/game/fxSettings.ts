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
