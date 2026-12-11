import type { BalanceId } from '../sim/types';

/** 16r: offline "Bộ thông số" choice (Hiện tại = v1, Mới = v2), persisted in localStorage. Online rooms ignore it. */
export const BALANCE_STORAGE_KEY = 'hkghpvp.balance.v1';

type Listener = (balance: BalanceId) => void;
const listeners = new Set<Listener>();
let cached: BalanceId | null = null;

function load(): BalanceId {
  try {
    if (typeof localStorage === 'undefined') return 'v1';
    return localStorage.getItem(BALANCE_STORAGE_KEY) === 'v2' ? 'v2' : 'v1';
  } catch {
    return 'v1';
  }
}

export function getBalanceSetting(): BalanceId {
  if (cached === null) cached = load();
  return cached;
}

export function setBalanceSetting(balance: BalanceId): void {
  if (cached === balance) return;
  cached = balance;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(BALANCE_STORAGE_KEY, balance);
  } catch {
    // storage unavailable: keep the in-memory value
  }
  for (const cb of [...listeners]) cb(balance);
}

export function onBalanceSettingChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
