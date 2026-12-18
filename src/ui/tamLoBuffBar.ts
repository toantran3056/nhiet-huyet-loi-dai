import { t } from '../i18n';
import type { FighterState } from '../sim/types';
import { createSkillIcon } from './svgIcons';
import { tamLoItemIconSvg } from './tamLoItemIcons';
import {
  buildTamLoStatusEffects,
  formatStatusSeconds,
  type TamLoStatusContext,
  type TamLoStatusEntry,
  type TamLoStatusIcon,
} from './tamLoStatusEffects';

export { tamLoBuffSecondsLeft } from './tamLoStatusEffects';

/**
 * 23d / 24b Tam Lộ status icons under the player card: every buff (jungle, ally, item, own stacks) and debuff
 * (enemy CC / poison / burn / item debuffs) on the local hero - see `tamLoStatusEffects.ts` for the list.
 * Debuffs come first with a red border, buffs follow with a gold (jungle/item) or green (ally/self) border. Timed
 * effects show a countdown (1 decimal under 3s) and a dark clock sweep for the elapsed part; stacks sit in the top-left
 * corner. Hover -> a small popup with the name, the effect text (real numbers) and the time left.
 */

const ICON = 30;

const SVG_HEAD = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">';
const INK = 'stroke="#1c130a" stroke-width="1.1"';
/** Small drawn glyphs (24x24) for effects without an item / skill icon. */
const STATUS_GLYPHS: Readonly<Record<string, string>> = {
  jBlue: `<path d="M12 2 L19 10 L12 22 L5 10 Z" fill="#e0f2fe" stroke="#0c4a6e" stroke-width="1.2"/><path d="M5 10 H19 M12 2 L9.5 10 L12 22 L14.5 10 Z" fill="none" stroke="#0c4a6e" stroke-width="0.9"/>`,
  jRed: `<path d="M12 2 C14 7 19 9 17.5 15 C16.5 19.5 13.5 22 12 22 C9 22 6 19 6 15 C6 11 8.8 9.6 10 6.2 C11.2 9 12.4 10 12.4 10 C13.4 7.6 13.2 4.8 12 2 Z" fill="#fde68a" stroke="#7c2d12" stroke-width="1.1"/>`,
  jIce: `<g stroke="#f0fdff" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" fill="none"/></g>`,
  jViking: `<path d="M3.5 4 C3.5 9 6 11.5 8 11.5 L8 14 C8 18 10 20.5 12 20.5 C14 20.5 16 18 16 14 L16 11.5 C18 11.5 20.5 9 20.5 4 C18.6 7 16.5 8.3 12 8.3 C7.5 8.3 5.4 7 3.5 4 Z" fill="#fef3c7" stroke="#78350f" stroke-width="1.1"/><path d="M12 11 V18" stroke="#78350f" stroke-width="1.2"/>`,
  jEye: `<path d="M2 12 C5.5 5.5 18.5 5.5 22 12 C18.5 18.5 5.5 18.5 2 12 Z" fill="#f5f3ff" stroke="#3b0764" stroke-width="1.2"/><circle cx="12" cy="12" r="3.6" fill="#7c3aed"/><circle cx="13.2" cy="10.8" r="1.1" fill="#fff"/>`,
  chain: `<g fill="none" stroke="#fef3c7" stroke-width="2.2"><rect x="3" y="8" width="9" height="6" rx="3" transform="rotate(-35 7.5 11)"/><rect x="12" y="10" width="9" height="6" rx="3" transform="rotate(-35 16.5 13)"/></g>`,
  skull: `<path d="M12 3 C7 3 4.5 6.5 4.5 10.5 C4.5 13 6 14.6 7.5 15.3 V19 H16.5 V15.3 C18 14.6 19.5 13 19.5 10.5 C19.5 6.5 17 3 12 3 Z" fill="#ecfccb" ${INK}/><circle cx="9" cy="11" r="1.8" fill="#1c130a"/><circle cx="15" cy="11" r="1.8" fill="#1c130a"/><path d="M10 19v-2.5M12 19v-2.5M14 19v-2.5" stroke="#1c130a"/>`,
  down: `<path d="M12 21 L4 12 H9 V3 H15 V12 H20 Z" fill="#ede9fe" ${INK}/>`,
  noPotion: `<path d="M9.5 3h5v4l3.5 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5V12l3.5-5z" fill="#fecdd3" ${INK}/><path d="M4 4 L20 20" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M4 4 L20 20" stroke="#7f1d1d" stroke-width="1.3" stroke-linecap="round"/>`,
  brokenRing: `<path d="M12 3a9 9 0 1 0 9 9" fill="none" stroke="#e2e8f0" stroke-width="2.6"/><path d="M15 3.6 13 8l4 1-2.6 4.4" fill="none" stroke="#fde68a" stroke-width="1.8" stroke-linejoin="round"/>`,
  crack: `<path d="M12 2 20 6v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" fill="#fde68a" ${INK}/><path d="M12 5 10 10l3.5 2-2.5 6" fill="none" stroke="#7c2d12" stroke-width="1.6" stroke-linejoin="round"/>`,
  drop: `<path d="M12 3 C15 8 18 11 18 15 A6 6 0 0 1 6 15 C6 11 9 8 12 3 Z" fill="#fecaca" ${INK}/><path d="M9.5 15.5a2.5 2.5 0 0 0 2.5 2.5" fill="none" stroke="#fff" stroke-width="1.4"/>`,
  flame: `<path d="M12 2 C14 7 19 9 17.5 15 C16.5 19.5 13.5 22 12 22 C9 22 6 19 6 15 C6 11 8.8 9.6 10 6.2 C11.2 9 12.4 10 12.4 10 C13.4 7.6 13.2 4.8 12 2 Z" fill="#fed7aa" stroke="#7c2d12" stroke-width="1.1"/>`,
  snail: `<path d="M3 18h15c2 0 3-1 3-2.5" fill="none" stroke="#e0f2fe" stroke-width="2"/><circle cx="11" cy="12" r="5.5" fill="#bae6fd" ${INK}/><path d="M11 12a2.2 2.2 0 1 1 2.2-2.2" fill="none" stroke="#1c130a" stroke-width="1.1"/><path d="M18 17 19 8M21 16 21.5 8.5" stroke="#e0f2fe" stroke-width="1.4"/>`,
  eyeOpen: `<path d="M2 12 C5.5 5.5 18.5 5.5 22 12 C18.5 18.5 5.5 18.5 2 12 Z" fill="#ffe4e6" ${INK}/><circle cx="12" cy="12" r="3.4" fill="#9f1239"/><path d="M12 2v2.5M5 4.5l1.5 2M19 4.5l-1.5 2" stroke="#ffe4e6" stroke-width="1.6"/>`,
  rage: `<path d="M12 2 14.5 8.5 21 9 16 13.5 17.5 21 12 17 6.5 21 8 13.5 3 9 9.5 8.5Z" fill="#fee2e2" ${INK}/><path d="M9 11.5l2 1M15 11.5l-2 1" stroke="#7f1d1d" stroke-width="1.4"/>`,
  banner: `<path d="M6 2v20" stroke="#fef3c7" stroke-width="2"/><path d="M7 3h12l-3 4.5 3 4.5H7z" fill="#fde68a" ${INK}/>`,
  leaf: `<path d="M4 20 C4 10 10 4 20 4 C20 14 14 20 4 20 Z" fill="#bbf7d0" ${INK}/><path d="M4 20 L15 9" stroke="#14532d" stroke-width="1.3"/>`,
  crown: `<path d="M3 18 4.5 7l4.5 4.5L12 4l3 7.5L19.5 7 21 18z" fill="#fde68a" ${INK}/>`,
  wing: `<path d="M3 15 C8 15 12 11 14 4 C17 8 19 12 21 18 C15 15 9 18 3 15 Z" fill="#e0f2fe" ${INK}/><path d="M9 15.5 13 9M13 16.5 16 11" stroke="#0c4a6e" stroke-width="1"/>`,
  fist: `<rect x="5" y="8" width="13" height="10" rx="3" fill="#fed7aa" ${INK}/><path d="M9 8v4M12.5 8v4M16 8.5v3.5M5 12h3" stroke="#1c130a" stroke-width="1"/>`,
  swords: `<path d="M4 4 16 16M20 4 8 16" stroke="#e0f2fe" stroke-width="2.2" stroke-linecap="round"/><path d="M14 18l4-4M10 18l-4-4" stroke="#fde68a" stroke-width="2"/>`,
  mark: `<circle cx="12" cy="12" r="8" fill="none" stroke="#f5d0fe" stroke-width="2"/><path d="M12 6v12M6 12h12" stroke="#f5d0fe" stroke-width="2"/><circle cx="12" cy="12" r="2.5" fill="#f5d0fe"/>`,
  shield: `<path d="M12 2 20 6v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" fill="#dbeafe" ${INK}/><path d="M12 5v14" stroke="#1e3a8a" stroke-width="1.2"/>`,
  home: `<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z" fill="#ccfbf1" ${INK}/>`,
};

const BORDER: Readonly<Record<'debuff' | 'jungle' | 'buff', string>> = {
  debuff: '#ef4444',
  jungle: '#e6c36a',
  buff: '#4ade80',
};

function borderOf(e: TamLoStatusEntry): string {
  if (e.kind === 'debuff') return BORDER.debuff;
  return 'item' in e.icon || e.icon.glyph.startsWith('j') ? BORDER.jungle : BORDER.buff;
}

function fillIcon(holder: HTMLElement, icon: TamLoStatusIcon): void {
  holder.textContent = '';
  if ('item' in icon) {
    holder.innerHTML = tamLoItemIconSvg(icon.item, ICON);
    return;
  }
  holder.style.background = `radial-gradient(circle at 35% 30%, ${icon.color}ee 0%, ${icon.color}aa 55%, #120c08 120%)`;
  if ('skill' in icon) {
    const svg = createSkillIcon(icon.skill);
    if (svg) {
      svg.setAttribute('width', String(ICON - 4));
      svg.setAttribute('height', String(ICON - 4));
      holder.appendChild(svg);
      return;
    }
  }
  holder.innerHTML = `${SVG_HEAD}${STATUS_GLYPHS[icon.glyph] ?? ''}</svg>`;
}

interface IconEls {
  readonly root: HTMLDivElement;
  readonly face: HTMLDivElement;
  readonly sweep: HTMLDivElement;
  readonly text: HTMLSpanElement;
  readonly stack: HTMLSpanElement;
  entry: TamLoStatusEntry;
  lastText: string;
  lastStack: string;
  lastDeg: number;
  seen: boolean;
}

export interface TamLoBuffBarHandle {
  readonly element: HTMLDivElement;
  /** `f` = the local hero (undefined / dead -> everything hidden). */
  update(f: FighterState | undefined, alive: boolean, ctx?: TamLoStatusContext): void;
  dispose(): void;
}

export function createTamLoBuffBar(): TamLoBuffBarHandle {
  const bar = document.createElement('div');
  bar.dataset.testid = 'tamlo-buff-bar';
  bar.style.cssText =
    'position:absolute;left:0.4rem;top:calc(100% + 0.35rem);display:flex;flex-wrap:wrap;gap:0.25rem;' +
    `max-width:${(ICON + 4) * 9}px;pointer-events:none;z-index:2;`;

  const tip = document.createElement('div');
  tip.dataset.testid = 'tamlo-buff-tooltip';
  tip.style.cssText =
    'position:absolute;left:0;top:0;display:none;width:240px;padding:6px 8px 7px;border-radius:7px;' +
    'background:linear-gradient(180deg,rgba(38,26,14,0.97),rgba(20,13,7,0.97));border:1px solid #c9a24b;' +
    'box-shadow:0 4px 14px rgba(0,0,0,0.6);color:#f5e9d0;font:12px/1.35 "Segoe UI",sans-serif;pointer-events:none;z-index:5;';
  const tipName = document.createElement('div');
  tipName.style.cssText = 'font-weight:700;font-size:13px;margin-bottom:2px;';
  const tipDesc = document.createElement('div');
  const tipTime = document.createElement('div');
  tipTime.style.cssText = 'margin-top:3px;color:#fcd34d;font-weight:600;';
  tip.append(tipName, tipDesc, tipTime);
  bar.appendChild(tip);

  const icons = new Map<string, IconEls>();
  let hovered: IconEls | null = null;
  let lastOrder = '';

  const renderTip = (el: IconEls): void => {
    const e = el.entry;
    const tag = t(e.kind === 'debuff' ? 'tamLo.status.debuffTag' : 'tamLo.status.buffTag');
    tipName.textContent = `${e.name}`;
    tipName.style.color = e.kind === 'debuff' ? '#fca5a5' : '#86efac';
    tipName.title = tag;
    tipDesc.textContent = e.tip;
    const left = formatStatusSeconds(e.ticks);
    tipTime.textContent = left ? t('tamLo.status.left', { sec: left.includes(':') ? left : `${left}s` }) : '';
    tipTime.style.display = left ? 'block' : 'none';
    tip.style.left = `${el.root.offsetLeft}px`;
    tip.style.top = `${el.root.offsetTop + ICON + 6}px`;
  };

  const makeIcon = (e: TamLoStatusEntry): IconEls => {
    const root = document.createElement('div');
    root.dataset.testid = `tamlo-buff-${e.key}`;
    root.dataset.kind = e.kind;
    root.style.cssText =
      `position:relative;width:${ICON}px;height:${ICON}px;border-radius:6px;display:flex;align-items:center;justify-content:center;` +
      `border:1.5px solid ${borderOf(e)};box-shadow:0 2px 5px rgba(0,0,0,0.55);` +
      'pointer-events:auto;cursor:help;overflow:hidden;box-sizing:border-box;background:#120c08;';
    const face = document.createElement('div');
    face.style.cssText =
      'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;line-height:0;' +
      'filter:drop-shadow(0 1px 1px rgba(0,0,0,0.6));';
    fillIcon(face, e.icon);
    const sweep = document.createElement('div');
    sweep.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    const text = document.createElement('span');
    text.style.cssText =
      'position:absolute;right:1px;bottom:0;font:700 10.5px/1.1 "Segoe UI",sans-serif;color:#fff;' +
      'text-shadow:0 0 3px #000,0 0 2px #000,0 0 1px #000;pointer-events:none;';
    const stack = document.createElement('span');
    stack.style.cssText =
      'position:absolute;left:1px;top:0;font:800 10px/1.1 "Segoe UI",sans-serif;color:#fde047;' +
      'text-shadow:0 0 3px #000,0 0 2px #000;pointer-events:none;';
    root.append(face, sweep, text, stack);
    const el: IconEls = { root, face, sweep, text, stack, entry: e, lastText: '', lastStack: '', lastDeg: -2, seen: true };
    root.addEventListener('mouseenter', () => {
      hovered = el;
      renderTip(el);
      tip.style.display = 'block';
    });
    root.addEventListener('mouseleave', () => {
      if (hovered === el) hovered = null;
      tip.style.display = 'none';
    });
    return el;
  };

  return {
    element: bar,
    update(f, alive, ctx): void {
      const list = f && alive ? buildTamLoStatusEffects(f, ctx) : [];
      for (const el of icons.values()) el.seen = false;
      const order = list.map((e) => e.key).join(',');
      for (const e of list) {
        let el = icons.get(e.key);
        if (!el) {
          el = makeIcon(e);
          icons.set(e.key, el);
        } else if (el.entry.icon !== e.icon && JSON.stringify(el.entry.icon) !== JSON.stringify(e.icon)) {
          fillIcon(el.face, e.icon);
        }
        el.entry = e;
        el.seen = true;
        const deg = e.total > 0 ? Math.round(Math.max(0, Math.min(1, 1 - e.ticks / e.total)) * 360) : -1;
        if (deg !== el.lastDeg) {
          el.lastDeg = deg;
          el.sweep.style.background = deg >= 0 ? `conic-gradient(rgba(0,0,0,0.58) ${deg}deg, rgba(0,0,0,0) 0deg)` : '';
        }
        const txt = e.amount ?? formatStatusSeconds(e.ticks);
        if (txt !== el.lastText) {
          el.lastText = txt;
          el.text.textContent = txt;
        }
        const st = e.stacks !== undefined && e.stacks > 0 ? String(e.stacks) : '';
        if (st !== el.lastStack) {
          el.lastStack = st;
          el.stack.textContent = st;
        }
      }
      for (const [key, el] of icons) {
        if (el.seen) continue;
        if (hovered === el) {
          hovered = null;
          tip.style.display = 'none';
        }
        el.root.remove();
        icons.delete(key);
      }
      // DOM order = list order (debuffs first), re-laid only when the set / order of effects changes; the tooltip goes
      // last so it paints above the icons.
      if (order !== lastOrder) {
        lastOrder = order;
        for (const e of list) bar.appendChild(icons.get(e.key)!.root);
        bar.appendChild(tip);
      }
      if (hovered) renderTip(hovered);
    },
    dispose(): void {
      bar.remove();
    },
  };
}
