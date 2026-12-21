import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface ConfirmModalOptions {
  readonly title?: string;
  readonly message: string;
  readonly okLabel?: string;
  readonly cancelLabel?: string;
  readonly testId?: string;
  readonly uiAudio: UiAudioController;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export interface ConfirmModalHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
  isMounted(): boolean;
}

/**
 * Confirmation modal (OK / Huỷ). Escape always cancels without triggering parent shortcuts.
 */
export function createConfirmModal(opts: ConfirmModalOptions): ConfirmModalHandle {
  let root: HTMLDivElement | null = null;
  const cleanups: Array<() => void> = [];

  const handleCancel = (): void => {
    opts.uiAudio.playClick();
    opts.onCancel();
  };

  const handleConfirm = (): void => {
    opts.uiAudio.playClick();
    opts.onConfirm();
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.style.zIndex = '90';
      root.dataset.testid = opts.testId ?? 'confirm-modal';
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.pauseCard ?? ''}`;
      card.style.maxWidth = '420px';
      attachCloudCorners(card);

      const title = document.createElement('h2');
      title.className = styles.modalTitle ?? '';
      title.textContent = opts.title ?? t('confirm.title');

      const msg = document.createElement('p');
      msg.textContent = opts.message;
      msg.style.cssText = 'margin:4px 0 12px;text-align:center;line-height:1.45;font-size:15px;color:#3d2415;font-weight:500';

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:10px;width:100%;justify-content:center';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = styles.btnSecondary ?? '';
      cancelBtn.style.flex = '1';
      cancelBtn.dataset.testid = 'btn-confirm-cancel';
      cancelBtn.textContent = opts.cancelLabel ?? t('confirm.cancel');
      cancelBtn.addEventListener('click', handleCancel);
      cleanups.push(() => cancelBtn.removeEventListener('click', handleCancel));
      cleanups.push(bindUiHoverAudio(cancelBtn, opts.uiAudio));

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = styles.btnPrimary ?? '';
      okBtn.style.flex = '1';
      okBtn.dataset.testid = 'btn-confirm-ok';
      okBtn.textContent = opts.okLabel ?? t('confirm.ok');
      okBtn.addEventListener('click', handleConfirm);
      cleanups.push(() => okBtn.removeEventListener('click', handleConfirm));
      cleanups.push(bindUiHoverAudio(okBtn, opts.uiAudio));

      const onKeyDown = (e: KeyboardEvent): void => {
        if (e.key === 'Escape' && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation?.();
          handleCancel();
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      cleanups.push(() => window.removeEventListener('keydown', onKeyDown, true));

      actions.append(okBtn, cancelBtn);
      card.append(title, msg, actions);
      root.appendChild(card);
      container.appendChild(root);
      cancelBtn.focus?.();
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      root?.remove();
      root = null;
    },
    isMounted(): boolean {
      return root !== null;
    },
  };
}
