import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';

export interface LoadingScreenHandle {
  mount(container: HTMLElement): void;
  setProgress(percent: number, stageKey: string): void;
  unmount(): void;
}

/**
 * Short transition loading card showing asset load and shader/VFX warmup progress.
 */
export function createLoadingScreen(): LoadingScreenHandle {
  let root: HTMLDivElement | null = null;
  let stageEl: HTMLDivElement | null = null;
  let fillEl: HTMLDivElement | null = null;
  let pctEl: HTMLDivElement | null = null;

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = `${styles.loadingBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'loading-screen';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.loadingCard ?? ''}`;
      attachCloudCorners(card);

      const title = document.createElement('h2');
      title.className = styles.loadingTitle ?? '';
      title.textContent = t('loading.title');

      stageEl = document.createElement('div');
      stageEl.className = styles.loadingStage ?? '';
      stageEl.dataset.testid = 'loading-stage';
      stageEl.textContent = t('loading.models');

      const track = document.createElement('div');
      track.className = styles.loadingTrack ?? '';
      fillEl = document.createElement('div');
      fillEl.className = styles.loadingFill ?? '';
      fillEl.style.width = '10%';
      track.appendChild(fillEl);

      pctEl = document.createElement('div');
      pctEl.className = styles.loadingPercent ?? '';
      pctEl.dataset.testid = 'loading-percent';
      pctEl.textContent = '10%';

      card.append(title, stageEl, track, pctEl);
      root.appendChild(card);
      container.appendChild(root);
    },
    setProgress(percent: number, stageKey: string): void {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      if (stageEl) stageEl.textContent = t(stageKey);
      if (fillEl) fillEl.style.width = `${clamped}%`;
      if (pctEl) pctEl.textContent = `${clamped}%`;
    },
    unmount(): void {
      root?.remove();
      root = null;
      stageEl = null;
      fillEl = null;
      pctEl = null;
    },
  };
}
