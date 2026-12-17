import { t } from '../i18n';
import { BUFF_BLUE_TICKS, BUFF_EYE_TICKS, BUFF_ICE_TICKS, BUFF_RED_TICKS, BUFF_VIKING_TICKS } from '../sim/tamLo/jungle';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import type { FighterItemState } from '../sim/types';

/**
 * 23d Tam Lộ jungle buff icons under the player card: Xanh, Đỏ, Hàn Băng, Viking, Mắt soi sáng. Each icon shows a
 * countdown (seconds) and a dark clock sweep for the elapsed part; hovering shows a short Vietnamese tooltip.
 */
export type TamLoBuffKey = 'blue' | 'red' | 'ice' | 'viking' | 'eye';

interface BuffDef {
  readonly key: TamLoBuffKey;
  readonly total: number;
  readonly color: string;
  readonly ticks: (inv: FighterItemState) => number;
  readonly svg: string;
}

const SVG_HEAD = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">';
const BUFFS: readonly BuffDef[] = [
  {
    key: 'blue',
    total: BUFF_BLUE_TICKS,
    color: '#2f8fe8',
    ticks: (i) => i.buffBlue,
    svg: `${SVG_HEAD}<path d="M12 2 L19 10 L12 22 L5 10 Z" fill="#e0f2fe" stroke="#0c4a6e" stroke-width="1.2"/><path d="M5 10 H19 M12 2 L9.5 10 L12 22 L14.5 10 Z" fill="none" stroke="#0c4a6e" stroke-width="0.9"/></svg>`,
  },
  {
    key: 'red',
    total: BUFF_RED_TICKS,
    color: '#d6402c',
    ticks: (i) => i.buffRed,
    svg: `${SVG_HEAD}<path d="M12 2 C14 7 19 9 17.5 15 C16.5 19.5 13.5 22 12 22 C9 22 6 19 6 15 C6 11 8.8 9.6 10 6.2 C11.2 9 12.4 10 12.4 10 C13.4 7.6 13.2 4.8 12 2 Z" fill="#fde68a" stroke="#7c2d12" stroke-width="1.1"/></svg>`,
  },
  {
    key: 'ice',
    total: BUFF_ICE_TICKS,
    color: '#38b6d6',
    ticks: (i) => i.buffIce,
    svg: `${SVG_HEAD}<g stroke="#f0fdff" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" fill="none"/></g></svg>`,
  },
  {
    key: 'viking',
    total: BUFF_VIKING_TICKS,
    color: '#b7791f',
    ticks: (i) => i.buffViking,
    svg: `${SVG_HEAD}<path d="M3.5 4 C3.5 9 6 11.5 8 11.5 L8 14 C8 18 10 20.5 12 20.5 C14 20.5 16 18 16 14 L16 11.5 C18 11.5 20.5 9 20.5 4 C18.6 7 16.5 8.3 12 8.3 C7.5 8.3 5.4 7 3.5 4 Z" fill="#fef3c7" stroke="#78350f" stroke-width="1.1"/><path d="M12 11 V18" stroke="#78350f" stroke-width="1.2"/></svg>`,
  },
  {
    key: 'eye',
    total: BUFF_EYE_TICKS,
    color: '#8b5cf6',
    ticks: (i) => Math.max(i.eye1, i.eye2),
    svg: `${SVG_HEAD}<path d="M2 12 C5.5 5.5 18.5 5.5 22 12 C18.5 18.5 5.5 18.5 2 12 Z" fill="#f5f3ff" stroke="#3b0764" stroke-width="1.2"/><circle cx="12" cy="12" r="3.6" fill="#7c3aed"/><circle cx="13.2" cy="10.8" r="1.1" fill="#fff"/></svg>`,
  },
];

interface IconEls {
  readonly root: HTMLDivElement;
  readonly sweep: HTMLDivElement;
  readonly text: HTMLSpanElement;
  lastSec: number;
}

export interface TamLoBuffBarHandle {
  readonly element: HTMLDivElement;
  update(inv: FighterItemState | undefined, alive: boolean): void;
  dispose(): void;
}

/** Seconds shown on a buff icon (ceil, real seconds). */
export function tamLoBuffSecondsLeft(ticks: number): number {
  return Math.max(0, Math.ceil(ticks / TAM_LO_TICKS_PER_REAL_SEC));
}

export function createTamLoBuffBar(): TamLoBuffBarHandle {
  const bar = document.createElement('div');
  bar.dataset.testid = 'tamlo-buff-bar';
  bar.style.cssText =
    'position:absolute;left:0.4rem;top:calc(100% + 0.35rem);display:flex;gap:0.3rem;pointer-events:none;z-index:2;';
  const icons = new Map<TamLoBuffKey, IconEls>();
  for (const b of BUFFS) {
    const root = document.createElement('div');
    root.dataset.testid = `tamlo-buff-${b.key}`;
    root.style.cssText =
      'position:relative;width:34px;height:34px;border-radius:7px;display:none;align-items:center;justify-content:center;' +
      `background:radial-gradient(circle at 35% 30%, ${b.color}ee 0%, ${b.color}aa 55%, #120c08 120%);` +
      'border:1.5px solid #e6c36a;box-shadow:0 2px 6px rgba(0,0,0,0.55), inset 0 0 6px rgba(255,255,255,0.25);' +
      'pointer-events:auto;cursor:help;overflow:hidden;';
    const glyph = document.createElement('span');
    glyph.innerHTML = b.svg;
    glyph.style.cssText = 'display:flex;filter:drop-shadow(0 1px 1px rgba(0,0,0,0.6));';
    const sweep = document.createElement('div');
    sweep.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    const text = document.createElement('span');
    text.style.cssText =
      'position:absolute;right:2px;bottom:0;font:700 11px/1.1 "Segoe UI",sans-serif;color:#fff;' +
      'text-shadow:0 0 3px #000,0 0 2px #000;pointer-events:none;';
    root.append(glyph, sweep, text);
    bar.appendChild(root);
    icons.set(b.key, { root, sweep, text, lastSec: -1 });
  }

  return {
    element: bar,
    update(inv, alive): void {
      for (const b of BUFFS) {
        const el = icons.get(b.key)!;
        const ticks = inv && alive ? b.ticks(inv) : 0;
        if (ticks <= 0) {
          if (el.root.style.display !== 'none') el.root.style.display = 'none';
          el.lastSec = -1;
          continue;
        }
        if (el.root.style.display !== 'flex') el.root.style.display = 'flex';
        const sec = tamLoBuffSecondsLeft(ticks);
        const elapsed = Math.max(0, Math.min(1, 1 - ticks / b.total));
        el.sweep.style.background = `conic-gradient(rgba(0,0,0,0.58) ${(elapsed * 360).toFixed(1)}deg, rgba(0,0,0,0) 0deg)`;
        if (sec !== el.lastSec) {
          el.lastSec = sec;
          el.text.textContent = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
          el.root.title = `${t(`tamLo.buff.${b.key}Tip`)}\n${t('tamLo.buff.left', { name: t(`tamLo.buff.${b.key}`), sec })}`;
        }
      }
    },
    dispose(): void {
      bar.remove();
    },
  };
}
