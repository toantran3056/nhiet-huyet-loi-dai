import type { BalanceId } from '../sim/types';

/** 16r/16ad: balance storage key kept for compatibility; 16ad retires v1 so getBalanceSetting() always returns 'v2'. */
export const BALANCE_STORAGE_KEY = 'hkghpvp.balance.v1';

type Listener = (balance: BalanceId) => void;
const listeners = new Set<Listener>();

export function getBalanceSetting(): BalanceId {
  return 'v2';
}

export function setBalanceSetting(_balance: BalanceId): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(BALANCE_STORAGE_KEY, 'v2');
  } catch {
    // storage unavailable: keep always-v2 behavior
  }
}

export function onBalanceSettingChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
