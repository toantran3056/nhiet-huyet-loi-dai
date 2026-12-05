import { SUPPORTED_LOCALES, t } from '../i18n';
import type { SettingsStore } from '../game/settings';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface SettingsModalOptions {
  readonly settingsStore: SettingsStore;
  readonly uiAudio: UiAudioController;
  readonly onClose: () => void;
}

export interface SettingsModalHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

/**
 * Shared Settings modal used from both the Title Screen and Pause Menu.
 * Updates Master/SFX/Music volumes, damage numbers visibility, graphics quality (SSAO/Shadow), and language.
 */
export function createSettingsModal(opts: SettingsModalOptions): SettingsModalHandle {
  let root: HTMLDivElement | null = null;
  const cleanups: Array<() => void> = [];

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const initial = opts.settingsStore.get();

      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'settings-modal';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.settingsCard ?? ''}`;
      attachCloudCorners(card);

      const title = document.createElement('h2');
      title.className = styles.modalTitle ?? '';
      title.style.textAlign = 'center';
      title.textContent = t('settings.title');

      // Audio Group
      const audioGroup = document.createElement('div');
      audioGroup.className = styles.settingsGroup ?? '';
      const audioTitle = document.createElement('h3');
      audioTitle.className = styles.sectionTitle ?? '';
      audioTitle.textContent = t('settings.audioSection');
      audioGroup.appendChild(audioTitle);

      const addSlider = (
        labelKey: string,
        testId: string,
        initialValue: number,
        onInput: (val01: number) => void
      ) => {
        const row = document.createElement('label');
        row.className = styles.sliderRow ?? '';

        const lbl = document.createElement('span');
        lbl.textContent = t(labelKey);

        const input = document.createElement('input');
        input.type = 'range';
        input.min = '0';
        input.max = '100';
        input.step = '1';
        input.value = String(Math.round(initialValue * 100));
        input.className = styles.sliderInput ?? '';
        input.dataset.testid = testId;

        const valEl = document.createElement('span');
        valEl.className = styles.sliderVal ?? '';
        valEl.textContent = `${input.value}%`;

        const handler = () => {
          const v = Math.max(0, Math.min(100, Number(input.value) || 0));
          valEl.textContent = `${v}%`;
          opts.uiAudio.unlockAndSync();
          onInput(v / 100);
        };
        input.addEventListener('input', handler);
        cleanups.push(() => input.removeEventListener('input', handler));

        row.append(lbl, input, valEl);
        audioGroup.appendChild(row);
      };

      addSlider('settings.masterVol', 'slider-master-vol', initial.masterVolume, (v) => {
        opts.settingsStore.update({ masterVolume: v });
      });
      addSlider('settings.sfxVol', 'slider-sfx-vol', initial.sfxVolume, (v) => {
        opts.settingsStore.update({ sfxVolume: v });
      });
      addSlider('settings.musicVol', 'slider-music-vol', initial.musicVolume, (v) => {
        opts.settingsStore.update({ musicVolume: v });
      });

      // Display & Graphics Group
      const displayGroup = document.createElement('div');
      displayGroup.className = styles.settingsGroup ?? '';
      const displayTitle = document.createElement('h3');
      displayTitle.className = styles.sectionTitle ?? '';
      displayTitle.textContent = t('settings.displaySection');
      displayGroup.appendChild(displayTitle);

      // Damage numbers toggle
      const dmgRow = document.createElement('div');
      dmgRow.className = styles.toggleRow ?? '';
      const dmgLbl = document.createElement('span');
      dmgLbl.style.fontSize = '0.82rem';
      dmgLbl.style.fontWeight = '600';
      dmgLbl.textContent = t('settings.damageNumbers');

      const dmgBtn = document.createElement('button');
      dmgBtn.type = 'button';
      dmgBtn.dataset.testid = 'toggle-damage-numbers';
      const syncDmgBtn = (on: boolean) => {
        dmgBtn.textContent = t(on ? 'select.on' : 'select.off');
        dmgBtn.className = `${styles.toggleBtn ?? ''} ${on ? (styles.toggleBtnOn ?? '') : ''}`;
        dmgBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      };
      syncDmgBtn(initial.showDamageNumbers);
      const onDmgClick = () => {
        opts.uiAudio.playClick();
        const next = !opts.settingsStore.get().showDamageNumbers;
        opts.settingsStore.update({ showDamageNumbers: next });
        syncDmgBtn(next);
      };
      dmgBtn.addEventListener('click', onDmgClick);
      cleanups.push(
        bindUiHoverAudio(dmgBtn, opts.uiAudio),
        () => dmgBtn.removeEventListener('click', onDmgClick)
      );
      dmgRow.append(dmgLbl, dmgBtn);
      displayGroup.appendChild(dmgRow);

      // Graphics quality selector
      const qualWrap = document.createElement('div');
      qualWrap.className = styles.optionGroup ?? '';
      const qualRowHeader = document.createElement('div');
      qualRowHeader.className = styles.optionLabelRow ?? '';
      const qualLabel = document.createElement('span');
      qualLabel.textContent = t('settings.graphicsQuality');
      const qualDesc = document.createElement('span');
      qualDesc.className = styles.optionSubNote ?? '';
      qualRowHeader.append(qualLabel, qualDesc);

      const qualSegs = document.createElement('div');
      qualSegs.className = styles.segmentedRow ?? '';
      const highBtn = document.createElement('button');
      highBtn.type = 'button';
      highBtn.dataset.testid = 'quality-high';
      highBtn.textContent = t('settings.qualityHigh');

      const medBtn = document.createElement('button');
      medBtn.type = 'button';
      medBtn.dataset.testid = 'quality-medium';
      medBtn.textContent = t('settings.qualityMedium');

      const syncQualityBtns = (q: 'high' | 'medium') => {
        highBtn.className = `${styles.segBtn ?? ''} ${q === 'high' ? (styles.segBtnActive ?? '') : ''}`;
        medBtn.className = `${styles.segBtn ?? ''} ${q === 'medium' ? (styles.segBtnActive ?? '') : ''}`;
        qualDesc.textContent = t(q === 'high' ? 'settings.qualityHighDesc' : 'settings.qualityMediumDesc');
      };
      syncQualityBtns(initial.quality);

      const onHighClick = () => {
        opts.uiAudio.playClick();
        opts.settingsStore.update({ quality: 'high' });
        syncQualityBtns('high');
      };
      const onMedClick = () => {
        opts.uiAudio.playClick();
        opts.settingsStore.update({ quality: 'medium' });
        syncQualityBtns('medium');
      };
      highBtn.addEventListener('click', onHighClick);
      medBtn.addEventListener('click', onMedClick);
      cleanups.push(
        bindUiHoverAudio(highBtn, opts.uiAudio),
        bindUiHoverAudio(medBtn, opts.uiAudio),
        () => {
          highBtn.removeEventListener('click', onHighClick);
          medBtn.removeEventListener('click', onMedClick);
        }
      );

      qualSegs.append(highBtn, medBtn);
      qualWrap.append(qualRowHeader, qualSegs);
      displayGroup.appendChild(qualWrap);

      // Language selector
      const langRow = document.createElement('div');
      langRow.className = styles.toggleRow ?? '';
      const langLbl = document.createElement('span');
      langLbl.style.fontSize = '0.82rem';
      langLbl.style.fontWeight = '600';
      langLbl.textContent = t('settings.language');

      const langSelect = document.createElement('select');
      langSelect.className = styles.selectInput ?? '';
      langSelect.dataset.testid = 'select-language';
      for (const loc of SUPPORTED_LOCALES) {
        const opt = document.createElement('option');
        opt.value = loc.code;
        opt.textContent = t(loc.labelKey);
        langSelect.appendChild(opt);
      }
      langSelect.value = initial.locale;
      const onLangChange = () => {
        opts.uiAudio.playClick();
        opts.settingsStore.update({ locale: langSelect.value as 'vi' });
      };
      langSelect.addEventListener('change', onLangChange);
      cleanups.push(() => langSelect.removeEventListener('change', onLangChange));
      langRow.append(langLbl, langSelect);
      displayGroup.appendChild(langRow);

      // Close button
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = styles.btnPrimary ?? '';
      closeBtn.dataset.testid = 'btn-close-settings';
      closeBtn.textContent = t('settings.close');
      const onCloseClick = () => {
        opts.uiAudio.playClick();
        opts.onClose();
      };
      closeBtn.addEventListener('click', onCloseClick);
      cleanups.push(
        bindUiHoverAudio(closeBtn, opts.uiAudio),
        () => closeBtn.removeEventListener('click', onCloseClick)
      );

      card.append(title, audioGroup, displayGroup, closeBtn);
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
