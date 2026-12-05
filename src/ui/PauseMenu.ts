import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface PauseMenuOptions {
  readonly uiAudio: UiAudioController;
  readonly onResume: () => void;
  readonly onOpenSettings: () => void;
  readonly onRestart: () => void;
  readonly onExitToSelect: () => void;
}

export interface PauseMenuHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

/**
 * Esc pause menu overlay: Resume, Settings, Rematch, Exit to Character Select.
 */
export function createPauseMenu(opts: PauseMenuOptions): PauseMenuHandle {
  let root: HTMLDivElement | null = null;
  const cleanups: Array<() => void> = [];

  const bindBtn = (el: HTMLButtonElement, action: () => void): void => {
    const fn = () => {
      opts.uiAudio.playClick();
      action();
    };
    el.addEventListener('click', fn);
    cleanups.push(() => el.removeEventListener('click', fn));
    cleanups.push(bindUiHoverAudio(el, opts.uiAudio));
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'pause-menu';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.pauseCard ?? ''}`;
      attachCloudCorners(card);

      const title = document.createElement('h2');
      title.className = styles.modalTitle ?? '';
      title.textContent = t('pause.title');

      const resumeBtn = document.createElement('button');
      resumeBtn.type = 'button';
      resumeBtn.className = styles.btnPrimary ?? '';
      resumeBtn.dataset.testid = 'btn-resume';
      resumeBtn.textContent = t('pause.resume');
      bindBtn(resumeBtn, opts.onResume);

      const settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = styles.btnSecondary ?? '';
      settingsBtn.dataset.testid = 'btn-pause-settings';
      settingsBtn.textContent = t('pause.settings');
      bindBtn(settingsBtn, opts.onOpenSettings);

      const restartBtn = document.createElement('button');
      restartBtn.type = 'button';
      restartBtn.className = styles.btnSecondary ?? '';
      restartBtn.dataset.testid = 'btn-pause-restart';
      restartBtn.textContent = t('pause.restart');
      bindBtn(restartBtn, opts.onRestart);

      const exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = styles.btnSecondary ?? '';
      exitBtn.dataset.testid = 'btn-pause-select';
      exitBtn.textContent = t('pause.exitSelect');
      bindBtn(exitBtn, opts.onExitToSelect);

      card.append(title, resumeBtn, settingsBtn, restartBtn, exitBtn);
      root.appendChild(card);
      container.appendChild(root);
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      root?.remove();
      root = null;
    },
  };
}
