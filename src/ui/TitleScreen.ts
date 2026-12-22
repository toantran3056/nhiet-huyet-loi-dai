import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { attachCloudCorners, createCrestEmblemSvg } from './svgIcons';
import { bindInstallButton } from './installApp';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface TitleScreenOptions {
  readonly uiAudio: UiAudioController;
  readonly onStart: () => void;
  readonly onOnline?: () => void;
  readonly onOpenSettings: () => void;
}

export interface TitleScreenHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

/**
 * Title screen floating gracefully over the live 3D Snow Citadel square:
 * "Nhiệt Huyết Lôi Đài", Start & Settings buttons.
 */
export function createTitleScreen(opts: TitleScreenOptions): TitleScreenHandle {
  let root: HTMLDivElement | null = null;
  let startBtn: HTMLButtonElement | null = null;
  let settingsBtn: HTMLButtonElement | null = null;
  let onlineBtn: HTMLButtonElement | null = null;
  const cleanups: Array<() => void> = [];

  const onStartClick = (): void => {
    opts.uiAudio.playClick();
    opts.onStart();
  };

  const onOnlineClick = (): void => {
    opts.uiAudio.playClick();
    opts.onOnline?.();
  };

  const onSettingsClick = (): void => {
    opts.uiAudio.playClick();
    opts.onOpenSettings();
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = `${styles.overlayRoot ?? ''} ${styles.titleBackdrop ?? ''}`;
      root.dataset.testid = 'title-screen';

      const hero = document.createElement('div');
      hero.className = `${styles.titleHero ?? ''} ${styles.overlayInteractive ?? ''}`;
      attachCloudCorners(hero);

      const crest = createCrestEmblemSvg();
      crest.style.marginBottom = '0.3rem';

      const badge = document.createElement('div');
      badge.className = styles.titleBadge ?? '';
      badge.textContent = t('title.badge');

      const title = document.createElement('h1');
      title.className = styles.titleMain ?? '';
      title.textContent = t('app.title');

      const sub = document.createElement('p');
      sub.className = styles.titleSub ?? '';
      sub.textContent = t('title.subtitle');

      hero.append(crest, badge, title, sub);

      const actions = document.createElement('div');
      actions.className = `${styles.titleActions ?? ''} ${styles.overlayInteractive ?? ''}`;

      startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = `${styles.btnPrimary ?? ''} ${styles.titleStartBtn ?? ''}`;
      startBtn.dataset.testid = 'btn-start';
      startBtn.textContent = t('title.start');
      startBtn.addEventListener('click', onStartClick);
      cleanups.push(bindUiHoverAudio(startBtn, opts.uiAudio));

      settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = `${styles.btnSecondary ?? ''} ${styles.titleSettingsBtn ?? ''}`;
      settingsBtn.dataset.testid = 'btn-settings';
      settingsBtn.textContent = t('title.settings');
      settingsBtn.addEventListener('click', onSettingsClick);
      cleanups.push(bindUiHoverAudio(settingsBtn, opts.uiAudio));

      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.className = styles.btnSecondary ?? '';
      installBtn.dataset.testid = 'btn-install';
      installBtn.textContent = t('install.button');
      cleanups.push(bindInstallButton(installBtn));
      const bottomRow = document.createElement('div');
      bottomRow.style.cssText = 'display:flex;gap:.7rem;justify-content:center';
      bottomRow.append(settingsBtn, installBtn);

      if (opts.onOnline) {
        onlineBtn = document.createElement('button');
        onlineBtn.type = 'button';
        onlineBtn.className = `${styles.btnPrimary ?? ''} ${styles.titleStartBtn ?? ''}`;
        onlineBtn.dataset.testid = 'btn-online';
        onlineBtn.textContent = t('title.online');
        onlineBtn.addEventListener('click', onOnlineClick);
        cleanups.push(bindUiHoverAudio(onlineBtn, opts.uiAudio));
        actions.append(startBtn, onlineBtn, bottomRow);
      } else {
        actions.append(startBtn, bottomRow);
      }
      root.append(hero, actions);
      container.appendChild(root);
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      startBtn?.removeEventListener('click', onStartClick);
      settingsBtn?.removeEventListener('click', onSettingsClick);
      onlineBtn?.removeEventListener('click', onOnlineClick);
      onlineBtn = null;
      startBtn = null;
      settingsBtn = null;
      root?.remove();
      root = null;
    },
  };
}
