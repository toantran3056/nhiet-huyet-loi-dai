import { SUPPORTED_LOCALES, t } from '../i18n';
import {
  getSecondaryFxEnabled,
  setSecondaryFxEnabled,
  getStatsOverlayEnabled,
  setStatsOverlayEnabled,
  getVfxIntensity,
  setVfxIntensity,
} from '../game/fxSettings';
import { getBalanceSetting, setBalanceSetting } from '../game/balanceSettings';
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
        targetGroup: HTMLElement,
        labelKey: string,
        testId: string,
        initialValue: number,
        onInput: (val01: number) => void,
        minPct = 0,
        maxPct = 100,
        stepPct = 1
      ) => {
        const row = document.createElement('label');
        row.className = styles.sliderRow ?? '';

        const lbl = document.createElement('span');
        lbl.textContent = t(labelKey);

        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(minPct);
        input.max = String(maxPct);
        input.step = String(stepPct);
        const clampedInitPct = Math.max(minPct, Math.min(maxPct, Math.round(initialValue * 100)));
        input.value = String(clampedInitPct);
        input.className = styles.sliderInput ?? '';
        input.dataset.testid = testId;

        const valEl = document.createElement('span');
        valEl.className = styles.sliderVal ?? '';
        valEl.textContent = `${input.value}%`;

        const handler = () => {
          const parsed = Number(input.value);
          const v = Math.max(minPct, Math.min(maxPct, Number.isFinite(parsed) ? parsed : minPct));
          valEl.textContent = `${v}%`;
          opts.uiAudio.unlockAndSync();
          onInput(v / 100);
        };
        input.addEventListener('input', handler);
        input.addEventListener('change', handler);
        cleanups.push(() => {
          input.removeEventListener('input', handler);
          input.removeEventListener('change', handler);
        });

        row.append(lbl, input, valEl);
        targetGroup.appendChild(row);
      };

      addSlider(audioGroup, 'settings.masterVol', 'slider-master-vol', initial.masterVolume, (v) => {
        opts.settingsStore.update({ masterVolume: v });
      });
      addSlider(audioGroup, 'settings.sfxVol', 'slider-sfx-vol', initial.sfxVolume, (v) => {
        opts.settingsStore.update({ sfxVolume: v });
      });
      addSlider(audioGroup, 'settings.voiceVol', 'slider-voice-vol', initial.voiceVolume, (v) => {
        opts.settingsStore.update({ voiceVolume: v });
      });
      addSlider(audioGroup, 'settings.musicVol', 'slider-music-vol', initial.musicVolume, (v) => {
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

      // Secondary effects ("Hiệu ứng phụ") checkbox
      const fxRow = document.createElement('label');
      fxRow.className = styles.toggleRow ?? '';
      const fxLbl = document.createElement('span');
      fxLbl.style.fontSize = '0.82rem';
      fxLbl.style.fontWeight = '600';
      fxLbl.textContent = t('settings.secondaryFx');
      const fxBox = document.createElement('input');
      fxBox.type = 'checkbox';
      fxBox.dataset.testid = 'toggle-secondary-fx';
      fxBox.checked = getSecondaryFxEnabled();
      fxBox.style.width = '1.2rem';
      fxBox.style.height = '1.2rem';
      const onFxChange = () => {
        opts.uiAudio.playClick();
        setSecondaryFxEnabled(fxBox.checked);
      };
      fxBox.addEventListener('change', onFxChange);
      cleanups.push(() => fxBox.removeEventListener('change', onFxChange));
      fxRow.append(fxLbl, fxBox);
      displayGroup.appendChild(fxRow);

      // VFX intensity ("Độ đậm hiệu ứng") slider: 20%..100%, step 5%
      addSlider(
        displayGroup,
        'settings.vfxIntensity',
        'slider-vfx-intensity',
        getVfxIntensity(),
        (v) => {
          setVfxIntensity(v);
        },
        20,
        100,
        5
      );

      // FPS/ping corner readout ("Chỉ số FPS/mạng"), also F8 in-match
      const stRow = document.createElement('label');
      stRow.className = styles.toggleRow ?? '';
      const stLbl = document.createElement('span');
      stLbl.style.fontSize = '0.82rem';
      stLbl.style.fontWeight = '600';
      stLbl.textContent = t('settings.statsOverlay');
      const stBox = document.createElement('input');
      stBox.type = 'checkbox';
      stBox.dataset.testid = 'toggle-stats-overlay';
      stBox.checked = getStatsOverlayEnabled();
      stBox.style.width = '1.2rem';
      stBox.style.height = '1.2rem';
      const onStChange = () => {
        opts.uiAudio.playClick();
        setStatsOverlayEnabled(stBox.checked);
      };
      stBox.addEventListener('change', onStChange);
      cleanups.push(() => stBox.removeEventListener('change', onStChange));
      stRow.append(stLbl, stBox);
      displayGroup.appendChild(stRow);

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
      type Q = 'high' | 'medium' | 'low';
      const qualDefs: ReadonlyArray<{ q: Q; key: string; descKey: string }> = [
        { q: 'high', key: 'settings.qualityHigh', descKey: 'settings.qualityHighDesc' },
        { q: 'medium', key: 'settings.qualityMedium', descKey: 'settings.qualityMediumDesc' },
        { q: 'low', key: 'settings.qualityLow', descKey: 'settings.qualityLowDesc' },
      ];
      const qualBtns = new Map<Q, HTMLButtonElement>();
      const syncQualityBtns = (cur: Q) => {
        for (const d of qualDefs) {
          qualBtns.get(d.q)!.className = `${styles.segBtn ?? ''} ${cur === d.q ? (styles.segBtnActive ?? '') : ''}`;
        }
        qualDesc.textContent = t(qualDefs.find((d) => d.q === cur)!.descKey);
      };
      for (const d of qualDefs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.testid = `quality-${d.q}`;
        btn.textContent = t(d.key);
        const onClick = () => {
          opts.uiAudio.playClick();
          opts.settingsStore.update({ quality: d.q });
          syncQualityBtns(d.q);
        };
        btn.addEventListener('click', onClick);
        cleanups.push(bindUiHoverAudio(btn, opts.uiAudio), () => btn.removeEventListener('click', onClick));
        qualBtns.set(d.q, btn);
        qualSegs.appendChild(btn);
      }
      syncQualityBtns(initial.quality);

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

      // 16r: offline balance set ("Bộ thông số": Hiện tại / Mới (thử nghiệm))
      const balWrap = document.createElement('div');
      balWrap.className = styles.optionGroup ?? '';
      const balHeader = document.createElement('div');
      balHeader.className = styles.optionLabelRow ?? '';
      const balLabel = document.createElement('span');
      balLabel.textContent = t('settings.balance');
      const balNote = document.createElement('span');
      balNote.className = styles.optionSubNote ?? '';
      balNote.textContent = t('settings.balanceNote');
      balHeader.append(balLabel, balNote);
      const balSegs = document.createElement('div');
      balSegs.className = styles.segmentedRow ?? '';
      const balDefs: ReadonlyArray<{ b: 'v1' | 'v2'; key: string }> = [
        { b: 'v1', key: 'settings.balanceV1' },
        { b: 'v2', key: 'settings.balanceV2' },
      ];
      const balBtns = new Map<'v1' | 'v2', HTMLButtonElement>();
      const syncBalanceBtns = (cur: 'v1' | 'v2') => {
        for (const d of balDefs) {
          const btn = balBtns.get(d.b)!;
          btn.className = `${styles.segBtn ?? ''} ${cur === d.b ? (styles.segBtnActive ?? '') : ''}`;
          btn.setAttribute('aria-pressed', cur === d.b ? 'true' : 'false');
        }
      };
      for (const d of balDefs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.testid = `balance-${d.b}`;
        btn.textContent = t(d.key);
        const onClick = () => {
          opts.uiAudio.playClick();
          setBalanceSetting(d.b);
          syncBalanceBtns(d.b);
        };
        btn.addEventListener('click', onClick);
        cleanups.push(bindUiHoverAudio(btn, opts.uiAudio), () => btn.removeEventListener('click', onClick));
        balBtns.set(d.b, btn);
        balSegs.appendChild(btn);
      }
      syncBalanceBtns(getBalanceSetting());
      balWrap.append(balHeader, balSegs);
      displayGroup.appendChild(balWrap);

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
