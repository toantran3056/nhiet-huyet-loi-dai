import type { AudioEngineHandle } from '../audio';
import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { createWuxiaSpeakerSvg } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface UiScreenHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

export interface AudioCornerPillOptions {
  readonly audio: AudioEngineHandle;
  readonly uiAudio: UiAudioController;
}

export interface AudioCornerPillHandle extends UiScreenHandle {
  setPlacement(placement: 'top-right' | 'bottom-right' | 'bottom-left'): void;
}

/**
 * Compact gold-trimmed mute toggle pill (`M`) matching the wuxia UI theme.
 */
export function createAudioCornerPill(opts: AudioCornerPillOptions): AudioCornerPillHandle {
  let button: HTMLButtonElement | null = null;
  let unsub: (() => void) | null = null;
  let unbindHover: (() => void) | null = null;
  let currentPlacement: 'top-right' | 'bottom-right' | 'bottom-left' = 'top-right';

  const applyPlacement = (): void => {
    if (!button) return;
    if (currentPlacement === 'bottom-left') {
      // 16ao: in a match the mute pill sits snug in the bottom-left corner (clear of the centred skill bar and the right-side minimap).
      button.style.top = 'auto';
      button.style.bottom = '0.9rem';
      button.style.right = 'auto';
      button.style.left = '1rem';
    } else if (currentPlacement === 'bottom-right') {
      button.style.top = 'auto';
      button.style.bottom = '0.9rem';
      button.style.left = 'auto';
      button.style.right = '1rem';
    } else {
      button.style.left = 'auto';
      button.style.bottom = 'auto';
      button.style.top = '0.9rem';
      button.style.right = '1rem';
    }
  };

  const syncVisual = (muted: boolean): void => {
    if (!button) return;
    const label = muted ? t('audio.unmute') : t('audio.mute');
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', muted ? 'true' : 'false');
    button.dataset.muted = muted ? 'true' : 'false';
    const iconSlot = button.querySelector('[data-role="icon"]');
    if (iconSlot) {
      iconSlot.replaceChildren(createWuxiaSpeakerSvg(muted));
    }
  };

  const onClick = (): void => {
    opts.uiAudio.unlockAndSync();
    opts.audio.toggleMuted();
    opts.uiAudio.playClick();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'm' || e.key === 'M') {
      opts.uiAudio.unlockAndSync();
      opts.audio.toggleMuted();
    }
  };

  return {
    mount(container: HTMLElement): void {
      if (button) return;
      button = document.createElement('button');
      button.type = 'button';
      button.className = styles.audioPill ?? '';
      button.dataset.testid = 'audio-toggle-btn';

      const iconSlot = document.createElement('span');
      iconSlot.dataset.role = 'icon';
      iconSlot.style.display = 'inline-flex';
      iconSlot.style.alignItems = 'center';

      const keyTag = document.createElement('span');
      keyTag.textContent = 'M';
      keyTag.style.fontFamily = 'var(--font-mono)';
      keyTag.style.fontSize = '0.7rem';
      keyTag.style.opacity = '0.85';

      button.append(iconSlot, keyTag);
      applyPlacement();
      syncVisual(opts.audio.isMuted());

      button.addEventListener('click', onClick);
      unbindHover = bindUiHoverAudio(button, opts.uiAudio);
      window.addEventListener('keydown', onKeyDown);
      unsub = opts.audio.subscribe(syncVisual);
      container.appendChild(button);
    },
    setPlacement(placement: 'top-right' | 'bottom-right' | 'bottom-left'): void {
      currentPlacement = placement;
      applyPlacement();
    },
    unmount(): void {
      unsub?.();
      unsub = null;
      unbindHover?.();
      unbindHover = null;
      if (button) {
        button.removeEventListener('click', onClick);
        button.remove();
        button = null;
      }
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}
