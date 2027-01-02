import { t } from '../i18n';
import { createConfirmModal, type ConfirmModalHandle } from './ConfirmModal';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface PauseMenuOptions {
  readonly uiAudio: UiAudioController;
  readonly onResume: () => void;
  readonly onOpenSettings: () => void;
  readonly onRestart: () => void;
  /** 100: text describing the paused moment for a bug report about the bots; no button when omitted. */
  readonly getSituation?: () => string;
  readonly onExitToSelect: () => void;
}

/** Copies `text`; false when the browser refuses (the caller then shows it for copying by hand). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface PauseMenuHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
  dismissConfirm(): boolean;
}

/**
 * Esc pause menu overlay: Resume, Settings, Rematch, Exit to Character Select.
 * Leaving the match (Restart / Exit to Select) asks for OK / Cancel confirmation first.
 */
export function createPauseMenu(opts: PauseMenuOptions): PauseMenuHandle {
  let root: HTMLDivElement | null = null;
  let confirmModal: ConfirmModalHandle | null = null;
  const cleanups: Array<() => void> = [];

  const dismissConfirm = (): boolean => {
    if (!confirmModal) return false;
    confirmModal.unmount();
    confirmModal = null;
    return true;
  };

  const askConfirm = (message: string, testId: string, onConfirm: () => void): void => {
    if (!root?.parentElement) return;
    dismissConfirm();
    confirmModal = createConfirmModal({
      message,
      testId,
      uiAudio: opts.uiAudio,
      onConfirm: () => {
        dismissConfirm();
        onConfirm();
      },
      onCancel: () => {
        dismissConfirm();
      },
    });
    confirmModal.mount(root.parentElement);
  };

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
      bindBtn(restartBtn, () => askConfirm(t('pause.confirmRestart'), 'confirm-restart-modal', opts.onRestart));

      const exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = styles.btnSecondary ?? '';
      exitBtn.dataset.testid = 'btn-pause-select';
      exitBtn.textContent = t('pause.exitSelect');
      bindBtn(exitBtn, () => askConfirm(t('pause.confirmExitSelect'), 'confirm-exit-modal', opts.onExitToSelect));

      card.append(title, resumeBtn, settingsBtn);
      const getSituation = opts.getSituation;
      if (getSituation) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = styles.btnSecondary ?? '';
        copyBtn.dataset.testid = 'btn-pause-copy';
        copyBtn.textContent = t('pause.copySituation');
        let manual: HTMLTextAreaElement | null = null;
        bindBtn(copyBtn, () => {
          const text = getSituation();
          void copyText(text).then((ok) => {
            if (ok) {
              copyBtn.textContent = t('pause.copyDone');
              return;
            }
            copyBtn.textContent = t('pause.copyManual');
            if (!manual) {
              manual = document.createElement('textarea');
              manual.readOnly = true;
              manual.rows = 5;
              manual.dataset.testid = 'pause-copy-text';
              copyBtn.after(manual);
            }
            manual.value = text;
            manual.select();
          });
        });
        card.appendChild(copyBtn);
      }
      card.append(restartBtn, exitBtn);
      root.appendChild(card);
      container.appendChild(root);
    },
    unmount(): void {
      dismissConfirm();
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      root?.remove();
      root = null;
    },
    dismissConfirm,
  };
}
