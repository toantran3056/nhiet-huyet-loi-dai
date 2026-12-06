import { t } from '../i18n';
import { listAllCharacters } from '../sim/characters';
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
    const av = document.createElement('div');
    av.className = `${styles.rosterAvatar ?? ''} ${locked ? (styles.rosterAvatarLocked ?? '') : ''}`;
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
    sb.textContent = locked ? t('select.comingSoon') : `${c.maxHp} HP`;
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
