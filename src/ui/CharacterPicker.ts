import { t } from '../i18n';
import { getCharacter, listAllCharacters } from '../sim/characters';
import { getBalanceSetting } from '../game/balanceSettings';
import { CHARACTER_TINTS } from '../render/character/tints';
import styles from './styles/ui.module.css';
import { createLockSvg, createSpearMiniSvg } from './svgIcons';

export interface CharacterPickerOptions {
  readonly selectedId: string;
  /** Selectable = clickable; the rest are greyed "Sắp ra mắt". */
  readonly isSelectable: (characterId: string) => boolean;
  readonly onPick: (characterId: string) => void;
  /** Prefix for data-testid (`<prefix>-<characterId>`). */
  readonly testIdPrefix?: string;
  readonly compact?: boolean;
}

export interface CharacterPickerHandle {
  readonly element: HTMLElement;
  setSelected(characterId: string): void;
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

/** Portrait + name cards for all characters; locked ones are greyed and not selectable. */
export function createCharacterPicker(opts: CharacterPickerOptions): CharacterPickerHandle {
  const grid = document.createElement('div');
  grid.className = styles.rosterGrid ?? '';
  if (opts.compact) {
    grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
    grid.style.gap = '0.3rem';
  }
  const prefix = opts.testIdPrefix ?? 'char-card';
  const cards = new Map<string, HTMLButtonElement>();
  let selected = opts.selectedId;

  const paint = (): void => {
    for (const [id, card] of cards) {
      const locked = !opts.isSelectable(id);
      card.className = `${styles.rosterCard ?? ''} ${locked ? (styles.rosterCardLocked ?? '') : ''} ${
        !locked && id === selected ? (styles.rosterCardActive ?? '') : ''
      }`;
    }
  };

  for (const c of listAllCharacters()) {
    const locked = !opts.isSelectable(c.id);
    const card = document.createElement('button');
    card.type = 'button';
    card.disabled = locked;
    card.setAttribute('aria-disabled', locked ? 'true' : 'false');
    card.dataset.testid = c.id === 'thietThuong' ? `${prefix}-thuong` : `${prefix}-${c.id}`;
    if (opts.compact) {
      card.style.padding = '0.3rem 0.2rem';
      card.style.gap = '0.12rem';
    }
    const av = document.createElement('div');
    av.className = `${styles.rosterAvatar ?? ''} ${locked ? (styles.rosterAvatarLocked ?? '') : ''}`;
    if (opts.compact) {
      av.style.width = '2.1rem';
      av.style.height = '2.1rem';
    }
    if (c.id === 'thietThuong' && !locked) {
      av.appendChild(createSpearMiniSvg());
    } else {
      const tint = CHARACTER_TINTS[c.id];
      if (tint !== undefined) av.style.background = `radial-gradient(circle at 50% 35%, ${hex(tint)}, #1a1410 85%)`;
      if (locked) av.appendChild(createLockSvg());
      else av.textContent = t(c.nameKey).slice(0, 1);
    }
    const nm = document.createElement('div');
    nm.className = styles.rosterName ?? '';
    nm.textContent = t(c.nameKey);
    const sb = document.createElement('div');
    sb.className = styles.rosterSub ?? '';
    sb.textContent = locked ? t('select.comingSoon') : `${getCharacter(c.id, getBalanceSetting()).maxHp} HP`; // 16ad: HP of the ruleset in use (v2)
    card.append(av, nm, sb);
    card.addEventListener('click', () => {
      if (!opts.isSelectable(c.id)) return;
      selected = c.id;
      paint();
      opts.onPick(c.id);
    });
    cards.set(c.id, card);
    grid.appendChild(card);
  }
  paint();
  return {
    element: grid,
    setSelected(id: string): void {
      selected = id;
      paint();
    },
  };
}

export interface BotCharSelectOptions {
  readonly selectedId: string;
  readonly isSelectable: (characterId: string) => boolean;
  readonly onPick: (characterId: string) => void;
  readonly testId: string;
}

/** Compact text-only dropdown (no portraits) to choose a bot's character. */
export function createBotCharSelect(opts: BotCharSelectOptions): HTMLSelectElement {
  const sel = document.createElement('select');
  sel.className = styles.botCharSelect ?? '';
  sel.dataset.testid = opts.testId;
  for (const c of listAllCharacters()) {
    if (!opts.isSelectable(c.id)) continue;
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = t(c.nameKey);
    sel.appendChild(o);
  }
  sel.value = opts.selectedId;
  sel.addEventListener('change', () => opts.onPick(sel.value));
  // Keep game hotkeys (F1..F5, WASD...) out of the dropdown.
  sel.addEventListener('keydown', (e) => e.stopPropagation());
  return sel;
}
