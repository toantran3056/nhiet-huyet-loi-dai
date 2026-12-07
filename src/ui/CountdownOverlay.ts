import { t } from '../i18n';
import styles from './styles/ui.module.css';

export interface CountdownOverlayHandle {
  mount(container: HTMLElement): void;
  setState(visible: boolean, round: number, label: string, isFight: boolean): void;
  unmount(): void;
}

/**
 * Center-screen round announcement and 3 - 2 - 1 - Chiến! countdown overlay.
 */
export function createCountdownOverlay(): CountdownOverlayHandle {
  let root: HTMLDivElement | null = null;
  let roundEl: HTMLDivElement | null = null;
  let valueEl: HTMLDivElement | null = null;
  let lastLabel = '';

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = styles.countdownOverlay ?? '';
      root.dataset.testid = 'countdown-overlay';
      root.style.display = 'none';

      roundEl = document.createElement('div');
      roundEl.className = styles.countdownRound ?? '';
      roundEl.dataset.testid = 'countdown-round';

      valueEl = document.createElement('div');
      valueEl.className = styles.countdownValue ?? '';
      valueEl.dataset.testid = 'countdown-value';

      root.append(roundEl, valueEl);
      container.appendChild(root);
    },
    setState(visible: boolean, round: number, label: string, isFight: boolean): void {
      if (!root || !roundEl || !valueEl) return;
      root.style.display = visible ? 'flex' : 'none';
      root.dataset.visible = visible ? 'true' : 'false';
      root.dataset.value = label;
      if (!visible) {
        lastLabel = '';
        return;
      }
      if (round > 0) {
        roundEl.style.display = '';
        roundEl.textContent = t('countdown.round', { round });
      } else {
        roundEl.style.display = 'none';
      }
      if (lastLabel !== label) {
        lastLabel = label;
        valueEl.textContent = label;
        valueEl.className = `${styles.countdownValue ?? ''} ${isFight ? (styles.countdownFight ?? '') : ''}`;
        // Retrigger crisp pop animation cleanly per step
        valueEl.style.animation = 'none';
        void valueEl.offsetWidth;
        valueEl.style.animation = '';
      }
    },
    unmount(): void {
      root?.remove();
      root = null;
      roundEl = null;
      valueEl = null;
      lastLabel = '';
    },
  };
}
