import { screenBox } from './viewportGuard';
import { t } from '../i18n';
import { SIM_TICK_RATE, ticksPerShownSecond } from '../sim/config';
import { getCharacter } from '../sim/characters';
import { COT_TRAN_MIN_HP, getSkill } from '../sim/skills';
import { TAM_LO_ACTIVE_ITEM_ID, TAM_LO_POTION_ID, TAM_LO_WARD_ID } from '../sim/tamLo/items';
import type { World } from '../sim/types';
import type { TouchAction } from '../game/input';
import { createHpPotionSvg, createLockSvg, createSkillIcon } from './svgIcons';
import { createTamLoItemIcon } from './tamLoItemIcons';
import { createSubSkillIcon } from './TamLoSubSkillPicker';
import { TAM_LO_SUB_SKILLS } from '../sim/tamLo/subSkills';

/**
 * On-screen controls for phones and tablets: joystick (left), skills / potion / ward buttons (right), drag on the empty
 * 3D view to turn the camera, pinch to zoom, tap an enemy to select it (again = normal attack). While active, `html.touch-ui` re-lays out the HUD for a
 * small landscape screen (all rules in CSS below, keyed by the HUD's data-testid).
 */
export interface TouchControlsOptions {
  readonly localPlayerId: number;
  readonly tamLo: boolean;
  /** Offline match: Esc opens the pause menu (online has its own leave button). */
  readonly canPause: boolean;
  /** 99: watching bots: the stick moves the camera, the fight buttons are gone. */
  readonly spectate?: boolean;
  /** Thế lực chiến / Tam Lộ have a scoreboard on Tab. */
  readonly hasScoreboard: boolean;
  readonly canvas: HTMLElement;
  readonly onAction: (a: TouchAction) => void;
  readonly onStick: (v: { readonly x: number; readonly y: number } | null) => void;
  readonly onTap: (clientX: number, clientY: number) => void;
  readonly onCameraDrag: (dx: number, dy: number) => void;
  readonly onCameraZoom: (factor: number) => void;
  readonly onWardAim: (v: { readonly x: number; readonly y: number }) => void;
  readonly onWardRelease: (plant: boolean) => void;
  /** 91b: directional aim skill (Cung Thủ F2 Xuyên Vân Tiễn) drag-to-aim & tap-to-toggle. */
  readonly onArrowAim?: (skillId: string, v: { readonly x: number; readonly y: number } | null) => void;
  readonly onArrowRelease?: (fire: boolean) => void;
  readonly isArrowAiming?: () => boolean;
  readonly isArrowReady?: (skillId: string) => boolean;
}

export interface TouchControlsHandle {
  update(world: World): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

const TAP_MAX_MS = 260;
const TAP_MAX_MOVE_PX = 12;
/** Stick travel (share of the base radius) below which it is at rest. */
const STICK_DEAD = 0.18;
/** Ward drag distance (px) for the full placing range. */
const WARD_DRAG_PX = 85;
const STYLE_ID = 'touch-ui-style';

/** Finger on this device's main screen (phone / tablet), or `?touch=1` for testing. */
export function isTouchFirstDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location?.search ?? '').get('touch') === '1') return true;
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** Finger position relative to the stick centre -> vector of length 0..1 (null inside the dead zone). */
export function stickVector(dx: number, dy: number, radius: number): { x: number; y: number } | null {
  const len = Math.hypot(dx, dy);
  if (radius <= 0 || len < radius * STICK_DEAD) return null;
  const k = Math.min(1, len / radius) / len;
  return { x: dx * k, y: dy * k };
}

/**
 * Where the minimap may start on a screen whose left side has a camera area of `inset` px (null = plain screen, the usual margin).
 * A camera island floats at mid height, so only the rounded corner matters; an older, wide notch still has to be passed.
 */
export function cornerInset(inset: number): { readonly left: number; readonly top: number } | null {
  if (inset <= 20) return null;
  if (inset >= 54) return { left: 16, top: 13 };
  return { left: Math.max(16, inset - 12), top: 10 };
}

/** Centre (from the bottom-right corner, --b units) of the i-th button: the corner, then a ring of 3, then a ring of 5. */
export function touchButtonSlot(i: number): readonly [number, number] {
  if (i <= 0) return [14, 14];
  const inner = i <= 3;
  const deg = inner ? 186 - (i - 1) * 50 : 186 - (i - 4) * 25;
  const r = inner ? 21 : 37;
  return [14 - r * Math.cos((deg * Math.PI) / 180), 14 + r * Math.sin((deg * Math.PI) / 180)];
}

// Sizes use --h (1% of the screen height, capped so tablets do not get huge buttons); buttons use --b, 30% smaller but never
// too small for a finger on a low phone screen.
const CSS = `
html.touch-ui{--h:min(1vh,5.4px);--b:max(.7*var(--h),3.3px);--cl:calc(2*var(--h));--ct:calc(2*var(--h));--sl:env(safe-area-inset-left,0px);--sr:env(safe-area-inset-right,0px);touch-action:none;overscroll-behavior:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
html.touch-ui canvas{touch-action:none}
.tc-root{position:fixed;inset:0;box-sizing:border-box;padding-left:var(--sl);z-index:29;pointer-events:none;font-family:var(--font-body)}
.tc-root.off{display:none}
.tc-zone{position:absolute;left:0;bottom:0;width:42%;height:56%;pointer-events:auto;touch-action:none}
.tc-base{position:absolute;left:calc(24*var(--b) + var(--sl));bottom:calc(24*var(--b));width:calc(36*var(--b));height:calc(36*var(--b));margin:0 0 calc(-18*var(--b)) calc(-18*var(--b));border-radius:50%;background:rgba(20,13,9,.34);border:2px solid rgba(248,218,124,.45);box-sizing:border-box;opacity:.7}
.tc-base.on{opacity:1;border-color:#fde68a}
.tc-knob{position:absolute;left:50%;top:50%;width:44%;height:44%;margin:-22% 0 0 -22%;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fde68a,#a16207 75%);box-shadow:0 2px 8px rgba(0,0,0,.6)}
.tc-btn{position:absolute;box-sizing:border-box;width:calc(var(--d)*var(--b));height:calc(var(--d)*var(--b));right:calc((var(--x) - var(--d)/2)*var(--b) + var(--sr));bottom:calc((var(--y) - var(--d)/2)*var(--b));border-radius:50%;padding:0;border:2px solid var(--gold-mid,#c9a24b);background:rgba(26,16,11,.82);color:#fde68a;display:flex;align-items:center;justify-content:center;pointer-events:auto;touch-action:none;font-weight:800;font-size:calc(var(--d)*.2*var(--b));line-height:1.05;text-align:center;overflow:hidden;box-shadow:0 3px 10px rgba(0,0,0,.5)}
.tc-btn>svg,.tc-btn>img,.tc-ic>svg,.tc-ic>img{width:72%;height:72%;pointer-events:none}
.tc-btn *{pointer-events:none}
.tc-ic{display:flex;width:100%;height:100%;align-items:center;justify-content:center}
.tc-btn.on{transform:scale(.93);border-color:#fff7c2;filter:brightness(1.25)}
.tc-btn.dim{opacity:.45}
.tc-btn.locked{opacity:.52;filter:saturate(.3) brightness(.72);border-color:rgba(148,163,184,.65)}
.tc-lock{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:1px;border-radius:50%;background:rgba(10,6,4,.42);pointer-events:none}
.tc-lock svg{width:34%;height:34%}
.tc-lock-t{font-size:max(8px,calc(var(--d)*.18*var(--b)));font-weight:800;line-height:1;color:#fde68a;text-shadow:0 1px 2px #000,0 0 3px #000;white-space:nowrap}
.tc-btn.nomp{filter:saturate(.3) brightness(.7)}
.tc-btn.active{border-color:#fef08a;box-shadow:0 0 0 2px #facc15,0 0 14px 4px rgba(250,204,21,.9),inset 0 0 10px rgba(253,224,71,.35)}
.tc-cd{position:absolute;inset:0;border-radius:50%;display:none;align-items:center;justify-content:center;color:#fff;font-size:calc(var(--d)*.3*var(--b));text-shadow:0 1px 3px #000}
.tc-n{position:absolute;right:16%;bottom:6%;font-size:calc(var(--d)*.26*var(--b));color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000}
.tc-strip{position:absolute;top:calc(2*var(--h));right:calc(42*var(--h) + var(--sr));display:flex;gap:calc(1.6*var(--h))}
.tc-mini{width:calc(9.5*var(--b));height:calc(9.5*var(--b));min-width:34px;min-height:34px;border-radius:9px;border:1.5px solid var(--gold-mid,#c9a24b);background:rgba(26,16,11,.8);color:#fde68a;font-size:calc(5*var(--b));padding:0;pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center}
.tc-mini svg{width:62%;height:62%}
.tc-cancel{position:absolute;left:50%;top:calc(24*var(--h));transform:translateX(-50%);padding:calc(2*var(--h)) calc(5*var(--h));border-radius:99px;background:rgba(127,29,29,.85);border:2px solid #fca5a5;color:#fff;font-weight:800;font-size:max(13px,calc(3.4*var(--h)));display:none}
.tc-cancel.show{display:block}
.tc-cancel.hot{background:#dc2626;transform:translateX(-50%) scale(1.1)}
.tc-rotate{position:fixed;inset:0;z-index:58;display:none;align-items:center;justify-content:center;padding:2rem;background:rgba(12,8,6,.93);color:#fde68a;font:700 1.15rem/1.5 var(--font-body);text-align:center;pointer-events:auto}
@media (orientation:portrait){.tc-rotate{display:flex}.tc-root.off~.tc-rotate,.tc-rotate.gone{display:none}}

html.touch-ui [data-testid=hud-skill-bar],html.touch-ui [data-testid=hotbar-reset],html.touch-ui [data-testid=hotbar-tooltip],html.touch-ui [data-testid=hud-controls-hint],html.touch-ui [data-testid=hud-tamlo-itembar],html.touch-ui [data-testid=hud-freecam-hint],html.touch-ui [data-testid=tamlo-buff-tooltip]{display:none!important}
html.touch-ui [data-testid=hud-player-frame]{transform:scale(calc(.62*var(--k)));transform-origin:0 0}
html.touch-ui [data-testid=hud-opponent-frame]{transform:scale(calc(.62*var(--k)));transform-origin:100% 0}
/* Own card = as compact as the target card: small portrait, name and level on one line, thin bars. */
html.touch-ui [data-testid=hud-player-frame]{min-width:17rem;max-width:17rem;box-sizing:border-box;gap:.45rem;padding:.3rem .45rem}
html.touch-ui [data-testid=hud-player-portrait]{width:2.6rem;height:2.6rem}
html.touch-ui :has(>[data-testid=hud-player-name]){position:relative;gap:.14rem;min-width:11rem}
html.touch-ui [data-testid=hud-player-name]{font-size:.8rem;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html.touch-ui.touch-tamlo [data-testid=hud-player-name]{max-width:6.2rem}
html.touch-ui [data-testid=hud-player-frame] :has(>[data-testid=hud-p1-hp-text]){height:.86rem}
html.touch-ui [data-testid=hud-player-frame] :has(>[data-testid=hud-p1-mp-text]){height:.66rem}
html.touch-ui [data-testid=hud-p1-rage-wrap]{height:.6rem}
html.touch-ui [data-testid=hud-p1-rage-text]{font-size:.54rem}
html.touch-ui [data-testid=hud-tamlo-xp-row]{position:absolute;right:0;top:0;width:6.2rem;height:.92rem;margin:0}
html.touch-ui [data-testid=hud-tamlo-level]{line-height:.8rem;font-size:.64rem}
html.touch-ui.touch-tamlo [data-testid=hud-player-frame]{position:fixed;transform:scale(calc(.56*var(--k)));left:calc(31*var(--h) + var(--cl));top:var(--ct)}
html.touch-ui.touch-tamlo [data-testid=hud-opponent-frame]{position:fixed;flex-direction:row;text-align:left;transform:scale(calc(.56*var(--k)));transform-origin:0 0;left:calc(32.5*var(--h) + 9.52rem*var(--k) + var(--cl));right:auto;top:var(--ct)}
html.touch-ui [data-testid=hud-round-pill],html.touch-ui:not(.touch-tamlo) [data-testid=hud-tlc-pill]{transform:scale(calc(.74*var(--k)));transform-origin:50% 0}
html.touch-ui.touch-tamlo [data-testid=hud-tlc-pill]{transform:scale(calc(.68*var(--k)));transform-origin:100% 0;top:calc(2*var(--h));right:calc(2*var(--h) + var(--sr))}
html.touch-ui [data-testid=tamlo-roster]{transform:scale(.476);transform-origin:100% 0;top:calc(13*var(--h));right:calc(2*var(--h) + var(--sr))}
html.touch-ui.touch-tamlo [data-testid=hud-target-sub]{order:2}
html.touch-ui.touch-tamlo [data-testid=hud-target-sub]:not(:empty)~*{order:1}
html.touch-ui.touch-tamlo :has(>[data-testid=hud-target-sub]){justify-content:flex-start!important}
html.touch-ui [data-testid=hud-team-blue]{transform:scale(calc(.6*var(--k)));transform-origin:0 0;top:calc(20*var(--h))}
html.touch-ui [data-testid=hud-team-red]{transform:scale(calc(.6*var(--k)));transform-origin:100% 0;top:calc(20*var(--h))}
html.touch-ui [data-testid=hud-tlc-kill-feed]{transform:scale(calc(.62*var(--k)));transform-origin:0 0;left:calc(2*var(--h) + var(--sl));right:auto;top:calc(34*var(--h));align-items:flex-start}
html.touch-ui [data-testid=hud-tamlo-alert]{top:calc(35*var(--h));font-size:max(12px,calc(3.6*var(--h)))}
html.touch-ui [data-testid=hud-tamlo-announce]{font-size:calc(8*var(--h));top:42%}
html.touch-ui [data-testid=hud-nhiet-dan],html.touch-ui [data-testid=hud-combo],html.touch-ui [data-testid=tamlo-recall-bar]{transform:scale(calc(.66*var(--k)));transform-origin:50% 100%}
html.touch-ui [data-testid=hud-tamlo-ward-hint],.tc-root.watch .tc-btn{display:none!important}
html.touch-ui [data-testid=tamlo-minimap]{left:var(--cl);top:var(--ct);right:auto;bottom:auto;width:calc(29*var(--h));height:calc(29*var(--h));box-sizing:border-box}
html.touch-ui [data-testid=tamlo-minimap].tc-big{left:50%;top:50%;transform:translate(-50%,-50%);width:92vh;height:92vh;max-width:94vw;max-height:94vw;z-index:37}
html.touch-ui [data-testid=hud-tamlo-shop]{top:2vh;width:calc(100vw - 24px - var(--sl) - var(--sr));max-width:900px;min-width:0;max-height:96vh;box-sizing:border-box;overflow-y:auto;touch-action:pan-y}
html.touch-ui [data-testid=hud-tamlo-shop-items],html.touch-ui [data-testid=hud-tamlo-shop-detail]{max-height:62vh;touch-action:pan-y}
html.touch-ui:not(.touch-tamlo) .tc-strip{right:calc(48*var(--h) + var(--sr))}
html.touch-ui [data-testid=tlc-tab-scoreboard]{pointer-events:auto;touch-action:pan-y;padding:.4rem calc(.75rem + var(--sr)) .4rem calc(.75rem + var(--sl))}
html.touch-ui [data-testid=tlc-tab-scoreboard]>*{pointer-events:auto;touch-action:pan-y;max-height:calc(100dvh - .8rem)}
html.touch-ui [data-testid=tlc-tab-scoreboard]>*>:has(>[data-testid=tlc-tab-close]){position:sticky;top:-.5rem;z-index:3;background:#fbf3df;padding:.25rem .8rem}
html.touch-ui [data-testid=tlc-tab-close]{padding:.45rem 1rem;border-radius:.5rem;background:#b93128;color:#fff8e1;font-size:.95rem;font-weight:800}
html.touch-ui.touch-match [data-testid=audio-toggle-btn]{display:none}
html.touch-ui [data-testid=stats-overlay]{left:50%!important;bottom:2px!important;transform:translateX(-50%)}
html.touch-ui [data-testid=btn-leave-match]{left:auto;bottom:auto;top:calc(14*var(--h));right:calc(41*var(--h) + var(--sr));padding:.25rem .55rem;font-size:.7rem;white-space:nowrap}
/* Tam Lộ: right beside the ten hero icons (222px wide before their .476 scale). */
html.touch-ui.touch-tamlo [data-testid=btn-leave-match]{top:calc(13*var(--h));right:calc(2*var(--h) + 112px + var(--sr))}
/* Nearly square screens (unfolded phones, narrow windows): no room between the player card and the score, so the strip goes below. */
@media (max-aspect-ratio:14/10){
html.touch-ui .tc-strip,html.touch-ui:not(.touch-tamlo) .tc-strip{top:calc(20*var(--h));right:calc(2*var(--h) + var(--sr))}
html.touch-ui.touch-tamlo [data-testid=hud-opponent-frame]{left:calc(31*var(--h) + var(--cl));top:calc(var(--ct) + 90px*var(--k))}
html.touch-ui.touch-tamlo .tc-strip{top:calc(13*var(--h));right:calc(2*var(--h) + 122px + var(--sr))}
html.touch-ui [data-testid=btn-leave-match],html.touch-ui.touch-tamlo [data-testid=btn-leave-match]{top:calc(13*var(--h) + 44px);right:calc(2*var(--h) + 122px + var(--sr))}
}
`;

const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  target: svg('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  recall: svg('<path d="M4 12l8-8 8 8M6 10v10h12V10M10 20v-6h4v6"/>'),
  shop: svg('<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 016 0v2"/>'),
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  score: svg('<path d="M5 20V11M12 20V4M19 20v-7"/>'),
  full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
};

const pressKey = (key: string, code: string): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
};

interface CdButton {
  readonly el: HTMLButtonElement;
  readonly icon: HTMLSpanElement;
  readonly cd: HTMLSpanElement;
  readonly n: HTMLSpanElement;
  readonly lock: HTMLSpanElement;
  readonly lockText: HTMLSpanElement;
  shown: string;
}

export function createTouchControls(opts: TouchControlsOptions): TouchControlsHandle {
  const html = document.documentElement;
  const abort = new AbortController();
  const on = { signal: abort.signal } as const;
  let paused = false;
  let active = false;

  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = opts.spectate ? 'tc-root watch off' : 'tc-root off';
  root.dataset.testid = 'touch-controls';
  const rotate = document.createElement('div');
  rotate.className = 'tc-rotate';
  rotate.dataset.testid = 'touch-rotate-hint';
  rotate.textContent = t('touch.rotate');
  rotate.addEventListener('click', () => rotate.classList.add('gone'), on);

  // ---- joystick ------------------------------------------------------------------------------------------------------
  const zone = document.createElement('div');
  zone.className = 'tc-zone';
  zone.dataset.testid = 'touch-stick-zone';
  const base = document.createElement('div');
  base.className = 'tc-base';
  const knob = document.createElement('div');
  knob.className = 'tc-knob';
  base.appendChild(knob);
  zone.appendChild(base);
  root.appendChild(zone);
  let stickId: number | null = null;
  let cx = 0;
  let cy = 0;
  let radius = 60;
  const moveStick = (e: PointerEvent): void => {
    const v = stickVector(e.clientX - cx, e.clientY - cy, radius);
    knob.style.transform = v ? `translate(${v.x * radius}px,${v.y * radius}px)` : '';
    opts.onStick(v);
  };
  const endStick = (): void => {
    if (stickId === null) return;
    stickId = null;
    knob.style.transform = '';
    base.className = 'tc-base';
    base.style.left = '';
    base.style.bottom = '';
    opts.onStick(null);
  };
  zone.addEventListener(
    'pointerdown',
    (e) => {
      if (stickId !== null || paused) return;
      e.preventDefault();
      stickId = e.pointerId;
      capture(zone, e.pointerId);
      const z = zone.getBoundingClientRect();
      radius = base.offsetWidth / 2 || 60;
      // The base jumps under the thumb, kept fully on screen.
      cx = Math.max(z.left + radius, e.clientX);
      cy = Math.min(z.bottom - radius, e.clientY);
      base.style.left = `${cx - z.left}px`;
      base.style.bottom = `${z.bottom - cy}px`;
      base.className = 'tc-base on';
      moveStick(e);
    },
    on,
  );
  zone.addEventListener('pointermove', (e) => e.pointerId === stickId && moveStick(e), on);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    zone.addEventListener(ev, (e) => e.pointerId === stickId && endStick(), on);
  }

  // ---- buttons -------------------------------------------------------------------------------------------------------
  /** Round button, diameter d (--b units). Without (x, y) its place comes from `layoutButtons`. */
  const isAimSkillBtn = (b: CdButton): boolean =>
    opts.tamLo && !!b.shown && getSkill(b.shown, 'tamLo')?.aimSkill === true;
  const button = (id: string, d: number, label: string, icon: string, press: () => void, skipAim?: () => boolean): CdButton => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'tc-btn';
    el.dataset.testid = `touch-${id}`;
    el.setAttribute('aria-label', label);
    el.style.setProperty('--d', String(d));
    const ic = document.createElement('span');
    ic.className = 'tc-ic';
    ic.innerHTML = icon;
    const cd = document.createElement('span');
    cd.className = 'tc-cd';
    const n = document.createElement('span');
    n.className = 'tc-n';
    const lock = document.createElement('span');
    lock.className = 'tc-lock';
    lock.dataset.testid = `touch-${id}-lock`;
    const lockIcon = createLockSvg();
    const lockText = document.createElement('span');
    lockText.className = 'tc-lock-t';
    lock.append(lockIcon, lockText);
    el.append(ic, cd, n, lock);
    el.addEventListener(
      'pointerdown',
      (e) => {
        if (skipAim?.()) return;
        e.preventDefault();
        if (paused) return;
        el.classList.add('on');
        press();
      },
      on,
    );
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(ev, () => el.classList.remove('on'), on);
    root.appendChild(el);
    return { el, icon: ic, cd, n, lock, lockText, shown: '' };
  };

  const place = (b: CdButton, x: number, y: number): void => {
    b.el.style.setProperty('--x', x.toFixed(1));
    b.el.style.setProperty('--y', y.toFixed(1));
  };
  let arrowPtrId: number | null = null;
  let arrowBtn: CdButton | null = null;
  let arrowCx = 0;
  let arrowCy = 0;
  let arrowRadius = 28;
  let arrowDownX = 0;
  let arrowDownY = 0;
  let arrowDownAt = 0;
  let arrowMoved = false;
  let arrowDragging = false;
  const skillBtns = [20, 16, 16, 16].map((d, i) => {
    const b: CdButton = button(
      `skill-${i + 1}`,
      d,
      `F${i + 1}`,
      '',
      () => {
        if (b.shown) opts.onAction({ skillId: b.shown });
      },
      () => isAimSkillBtn(b),
    );
    if (opts.tamLo) {
      b.el.addEventListener(
        'pointerdown',
        (e) => {
          if (!isAimSkillBtn(b) || paused || arrowPtrId !== null) return;
          e.preventDefault();
          if (b.el.dataset.locked === 'true') {
            opts.onAction({ skillId: b.shown });
            return;
          }
          const alreadyAiming = opts.isArrowAiming?.() === true;
          if (!alreadyAiming && opts.isArrowReady && !opts.isArrowReady(b.shown)) return;
          b.el.classList.add('on');
          arrowPtrId = e.pointerId;
          arrowBtn = b;
          capture(b.el, e.pointerId);
          const r = b.el.getBoundingClientRect();
          arrowCx = r.width > 0 ? r.left + r.width * 0.5 : e.clientX;
          arrowCy = r.height > 0 ? r.top + r.height * 0.5 : e.clientY;
          arrowRadius = r.width > 0 ? Math.min(r.width, r.height) * 0.5 : 28;
          arrowDownX = e.clientX;
          arrowDownY = e.clientY;
          arrowDownAt = performance.now();
          arrowMoved = false;
          arrowDragging = false;
        },
        on,
      );
      b.el.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerId !== arrowPtrId || arrowBtn !== b) return;
          if (Math.hypot(e.clientX - arrowDownX, e.clientY - arrowDownY) > TAP_MAX_MOVE_PX) arrowMoved = true;
          if (!arrowMoved && performance.now() - arrowDownAt <= TAP_MAX_MS) return;
          arrowDragging = true;
          const dx = e.clientX - arrowCx;
          const dy = e.clientY - arrowCy;
          const dist = Math.hypot(dx, dy);
          const cancelR = Math.max(16, arrowRadius * 0.55);
          cancelEl.textContent = t('touch.aimCancel');
          cancelEl.className = dist <= cancelR ? 'tc-cancel show hot' : 'tc-cancel show';
          opts.onArrowAim?.(b.shown, dist <= cancelR ? null : { x: dx, y: dy });
        },
        on,
      );
      const endArrow = (e: PointerEvent, allowFire: boolean): void => {
        if (e.pointerId !== arrowPtrId || arrowBtn !== b) return;
        const wasDrag = arrowDragging || arrowMoved || performance.now() - arrowDownAt > TAP_MAX_MS;
        const dx = e.clientX - arrowCx;
        const dy = e.clientY - arrowCy;
        const dist = Math.hypot(dx, dy);
        const cancelR = Math.max(16, arrowRadius * 0.55);
        arrowPtrId = null;
        arrowBtn = null;
        arrowDragging = false;
        b.el.classList.remove('on');
        cancelEl.className = 'tc-cancel';
        cancelEl.textContent = t('touch.wardCancel');
        if (!allowFire) {
          if (wasDrag) opts.onArrowRelease?.(false);
          return;
        }
        if (!wasDrag) {
          opts.onAction({ skillId: b.shown });
        } else {
          opts.onArrowRelease?.(dist > cancelR);
        }
      };
      b.el.addEventListener('pointerup', (e) => endArrow(e, true), on);
      b.el.addEventListener('pointercancel', (e) => endArrow(e, false), on);
    }
    return b;
  });
  const runBtn = button('skill-5', 13, 'F5', '', () => {
    if (runBtn.shown) opts.onAction({ skillId: runBtn.shown });
  });
  const switchBtn = button('switch', 12.5, t('touch.switchTarget'), ICONS.target, () => opts.onAction('switchTarget'));
  const potionBtn = button('potion', 12.5, t('touch.potion'), '', () => opts.onAction('potion'));
  if (opts.tamLo) potionBtn.icon.replaceChildren(createTamLoItemIcon(TAM_LO_POTION_ID, 34));
  else potionBtn.icon.replaceChildren(createHpPotionSvg());

  let wardBtn: CdButton | null = null;
  let itemBtn: CdButton | null = null;
  let shopBtn: CdButton | null = null;
  let subBtn0: CdButton | null = null;
  let subBtn1: CdButton | null = null;
  const cancelEl = document.createElement('div');
  cancelEl.className = 'tc-cancel';
  cancelEl.textContent = t('touch.wardCancel');
  if (opts.tamLo) {
    let wardId: number | null = null;
    let wx = 0;
    let wy = 0;
    wardBtn = button('ward', 12.5, t('touch.ward'), '', () => undefined);
    wardBtn.icon.replaceChildren(createTamLoItemIcon(TAM_LO_WARD_ID, 34));
    const el = wardBtn.el;
    const overCancel = (e: PointerEvent): boolean => {
      const r = cancelEl.getBoundingClientRect();
      return e.clientX >= r.left - 12 && e.clientX <= r.right + 12 && e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12;
    };
    const finish = (plant: boolean): void => {
      wardId = null;
      cancelEl.className = 'tc-cancel';
      opts.onWardRelease(plant);
    };
    el.addEventListener(
      'pointerdown',
      (e) => {
        if (wardId !== null || paused) return;
        wardId = e.pointerId;
        capture(el, e.pointerId);
        wx = e.clientX;
        wy = e.clientY;
        cancelEl.className = 'tc-cancel show';
        opts.onWardAim({ x: 0, y: 0 });
      },
      on,
    );
    el.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== wardId) return;
        cancelEl.classList.toggle('hot', overCancel(e));
        opts.onWardAim({ x: (e.clientX - wx) / WARD_DRAG_PX, y: (e.clientY - wy) / WARD_DRAG_PX });
      },
      on,
    );
    el.addEventListener('pointerup', (e) => e.pointerId === wardId && finish(!overCancel(e)), on);
    el.addEventListener('pointercancel', (e) => e.pointerId === wardId && finish(false), on);

    itemBtn = button('item', 12.5, t('touch.item'), '', () => pressKey('t', 'KeyT'));
    itemBtn.icon.replaceChildren(createTamLoItemIcon(TAM_LO_ACTIVE_ITEM_ID, 34));
    subBtn0 = button('sub0', 12.5, t('subSkill.slot1'), '', () => opts.onAction({ subSkillSlot: 0 }));
    subBtn1 = button('sub1', 12.5, t('subSkill.slot2'), '', () => opts.onAction({ subSkillSlot: 1 }));
    place(subBtn0, 67, 10);
    place(subBtn1, 67, 25);
    place(button('recall', 12.5, t('touch.recall'), ICONS.recall, () => opts.onAction('recall')), 82, 10);
    shopBtn = button('shop', 12.5, t('touch.shop'), ICONS.shop, () => undefined);
    place(shopBtn, 97, 10);
    // Opens on release, so the same touch cannot also press something inside the panel.
    shopBtn.el.addEventListener('click', () => !paused && pressKey('p', 'KeyP'), on);
    root.appendChild(cancelEl);
  }

  /** Packs the buttons around the corner for this character's skill count, so nothing is left hanging away from the thumb. */
  let laidOutFor = -1;
  const layoutButtons = (): void => {
    const skills = skillBtns.filter((b) => b.shown);
    const key = skills.length * 2 + (runBtn.shown ? 1 : 0);
    if (key === laidOutFor) return;
    laidOutFor = key;
    // The item button comes last: buying it must not move the others.
    const order = [...skills, runBtn.shown ? runBtn : null, potionBtn, wardBtn, switchBtn, itemBtn].filter((b) => b !== null);
    order.forEach((b, i) => {
      const [x, y] = touchButtonSlot(i);
      place(b, x, y);
    });
  };

  // ---- top strip -----------------------------------------------------------------------------------------------------
  const strip = document.createElement('div');
  strip.className = 'tc-strip';
  /** The tap that closes the scoreboard may still click the strip button lying underneath. */
  let scoreClosedAt = -1000;
  const mini = (id: string, label: string, icon: string, press: () => void): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tc-mini';
    b.dataset.testid = `touch-${id}`;
    b.setAttribute('aria-label', label);
    b.innerHTML = icon;
    b.addEventListener('click', () => performance.now() - scoreClosedAt > 500 && press(), on);
    strip.appendChild(b);
  };
  if (document.fullscreenEnabled) {
    mini('fullscreen', t('touch.fullscreen'), ICONS.full, () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
        return;
      }
      void document.documentElement
        .requestFullscreen()
        .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
        .catch(() => undefined);
    });
  }
  if (opts.hasScoreboard) mini('score', t('touch.scoreboard'), ICONS.score, () => pressKey('Tab', 'Tab'));
  if (opts.canPause) mini('pause', t('touch.pause'), ICONS.pause, () => pressKey('Escape', 'Escape'));
  root.appendChild(strip);

  // ---- 3D view: drag = camera, pinch = zoom, tap = select --------------------------------------------------------------
  const fingers = new Map<number, { x: number; y: number; x0: number; y0: number; at: number; moved: boolean }>();
  const spread = (): number => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  opts.canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!isFinger(e)) return;
      activate();
      if (paused || fingers.size >= 2) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now(), moved: fingers.size > 0 });
      capture(opts.canvas, e.pointerId);
    },
    on,
  );
  opts.canvas.addEventListener(
    'pointermove',
    (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const before = spread();
      const dx = e.clientX - f.x;
      const dy = e.clientY - f.y;
      f.x = e.clientX;
      f.y = e.clientY;
      if (Math.hypot(f.x - f.x0, f.y - f.y0) > TAP_MAX_MOVE_PX) f.moved = true;
      if (fingers.size === 2) {
        const after = spread();
        if (before > 10 && after > 10) opts.onCameraZoom(before / after);
      } else if (f.moved) opts.onCameraDrag(dx, dy);
    },
    on,
  );
  opts.canvas.addEventListener(
    'pointerup',
    (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      fingers.delete(e.pointerId);
      if (!f.moved && !paused && performance.now() - f.at <= TAP_MAX_MS) opts.onTap(e.clientX, e.clientY);
    },
    on,
  );
  opts.canvas.addEventListener('pointercancel', (e) => void fingers.delete(e.pointerId), on);

  // ---- minimap: tap enlarges it; on the big map tap = go there, hold = look; tapping outside closes it -------------------
  let mapDownAt = 0;
  const minimapEl = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid=tamlo-minimap]');
  window.addEventListener(
    'pointerdown',
    (e) => {
      const map = active ? minimapEl() : null;
      if (!map) return;
      const inside = map.contains(e.target as Node);
      if (inside && opts.isArrowAiming?.()) return;
      mapDownAt = performance.now();
      if (map.classList.contains('tc-big')) {
        if (inside) return;
        map.classList.remove('tc-big');
      } else if (inside) map.classList.add('tc-big');
      else return;
      e.preventDefault();
      e.stopPropagation();
      mapDownAt = 0;
    },
    { capture: true, signal: abort.signal },
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      const map = active ? minimapEl() : null;
      // A quick tap on the big map gave the move order: get it out of the way.
      if (map?.classList.contains('tc-big') && map.contains(e.target as Node) && mapDownAt > 0 && performance.now() - mapDownAt < 200) {
        window.setTimeout(() => map.classList.remove('tc-big'), 120);
      }
    },
    { capture: true, signal: abort.signal },
  );

  // The scoreboard covers the button that opened it: a tap anywhere on it closes it. Pointer events, not 'click': iPhones send no
  // click for a tap on plain (non-button) elements.
  const onScoreboard = (e: Event): boolean => e.target instanceof Element && e.target.closest('[data-testid=tlc-tab-scoreboard]') !== null;
  let scoreTap: { id: number; x: number; y: number } | null = null;
  window.addEventListener(
    'pointerdown',
    (e) => {
      scoreTap = active && onScoreboard(e) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    },
    on,
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      const tap = scoreTap;
      scoreTap = null;
      // A drag scrolls the table instead.
      if (!tap || tap.id !== e.pointerId || Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_MAX_MOVE_PX) return;
      scoreClosedAt = performance.now();
      pressKey('Tab', 'Tab');
    },
    on,
  );

  const syncScale = (): void => {
    const corner = cornerInset(parseFloat(getComputedStyle(root).paddingLeft) || 0);
    if (corner) {
      html.style.setProperty('--cl', `${corner.left}px`);
      html.style.setProperty('--ct', `${corner.top}px`);
    } else {
      html.style.removeProperty('--cl');
      html.style.removeProperty('--ct');
    }
    // HUD cards are laid out in rem for desktop: scale them with the screen height (1 at 390 px, up to 1.4).
    html.style.setProperty('--k', String(Math.max(0.8, Math.min(1.4, screenBox().height / 390)).toFixed(3)));
  };
  const activate = (): void => {
    if (active) return;
    active = true;
    html.classList.add('touch-ui', 'touch-match');
    html.classList.toggle('touch-tamlo', opts.tamLo);
    root.classList.toggle('off', paused);
    syncScale();
  };
  window.addEventListener('resize', () => active && syncScale(), on);
  document.body.append(root, rotate);
  if (isTouchFirstDevice()) activate();

  // ---- per frame -----------------------------------------------------------------------------------------------------
  const setText = (el: HTMLElement, v: string): void => {
    if (el.textContent !== v) el.textContent = v;
  };
  let ticksPerSecond = SIM_TICK_RATE;
  const setCooldown = (b: CdButton, left: number, total: number): void => {
    if (left <= 0 || total <= 0) {
      if (b.cd.style.display !== 'none') b.cd.style.display = 'none';
      return;
    }
    const deg = Math.round(Math.min(1, left / total) * 360);
    b.cd.style.display = 'flex';
    b.cd.style.background = `conic-gradient(rgba(10,6,4,.8) ${deg}deg,rgba(10,6,4,.25) ${deg}deg)`;
    const sec = left / ticksPerSecond;
    setText(b.cd, sec >= 1 ? String(Math.ceil(sec)) : sec.toFixed(1));
  };
  const setSkill = (b: CdButton, skillId: string | null | undefined, me: World['fighters'][number], mode: World['config']['mode']): void => {
    const id = skillId ?? '';
    if (b.shown !== id || !b.el.dataset.init) {
      b.shown = id;
      b.el.dataset.init = '1';
      b.el.style.display = id ? '' : 'none';
      const icon = id ? createSkillIcon(id) : null;
      if (icon) b.icon.replaceChildren(icon);
      else b.icon.textContent = id ? t(`skill.${id}`) : '';
      if (id !== 'baoDoc') {
        setText(b.n, '');
        b.el.classList.remove('dim');
      }
    }
    if (!id) return;
    const def = getSkill(id, mode);
    const locked = !!def && def.minLevel !== undefined && me.level < def.minLevel;
    b.el.dataset.locked = locked ? 'true' : 'false';
    b.el.classList.toggle('locked', locked);
    if (locked) {
      b.lock.style.display = 'flex';
      setText(b.lockText, t('skill.lockBadge', { level: def!.minLevel! }));
    } else {
      b.lock.style.display = 'none';
    }
    setCooldown(b, locked ? 0 : (me.cooldowns[id] ?? 0), def?.cooldown ?? 0);
    const noDocTan = id === 'baoDoc' && me.characterId === 'ninja' && (me.docTan ?? 0) <= 0;
    const isToggleActive = id === 'cotTran' && me.cotTranOn;
    const lowHpCotTran = id === 'cotTran' && !me.cotTranOn && me.hp < COT_TRAN_MIN_HP;
    if (id === 'baoDoc') {
      setText(b.n, String(Math.max(0, me.docTan ?? 0)));
      b.el.classList.toggle('dim', noDocTan);
    }
    b.el.dataset.active = isToggleActive ? 'true' : 'false';
    b.el.classList.toggle('active', isToggleActive);
    b.el.classList.toggle('nomp', !locked && ((!!def && me.mp < def.mpCost) || noDocTan || lowHpCotTran));
  };

  return {
    update(world: World): void {
      if (!active || opts.spectate) return;
      const me = world.fighters.find((f) => f.id === opts.localPlayerId);
      if (!me) return;
      ticksPerSecond = ticksPerShownSecond(world.config.mode);
      const skills = getCharacter(me.characterId, world.config.balance, world.config.mode).skills;
      skillBtns.forEach((b, i) => setSkill(b, skills[i], me, world.config.mode));
      setSkill(runBtn, skills[4], me, world.config.mode);
      layoutButtons();
      const potions = opts.tamLo ? me.inv.potions : me.hpPotions;
      setText(potionBtn.n, Number.isFinite(potions) ? String(potions) : '∞');
      potionBtn.el.classList.toggle('dim', potions <= 0);
      setCooldown(potionBtn, opts.tamLo ? 0 : me.hpPotionCd, world.config.potionCooldownTicks);
      if (wardBtn) {
        setText(wardBtn.n, String(me.inv.wards));
        wardBtn.el.classList.toggle('dim', me.inv.wards <= 0);
      }
      if (itemBtn) {
        const has = me.inv.slots.includes(TAM_LO_ACTIVE_ITEM_ID);
        itemBtn.el.style.display = has ? '' : 'none';
        if (has) setCooldown(itemBtn, me.inv.activeCd, Math.max(me.inv.activeCd, 1));
      }
      if (shopBtn) setText(shopBtn.n, String(me.inv.gold));
      if (subBtn0 && subBtn1 && me.subSkills) {
        for (const idx of [0, 1] as const) {
          const b = idx === 0 ? subBtn0 : subBtn1;
          const sid = me.subSkills.slots[idx];
          if (b.shown !== sid) {
            b.shown = sid;
            b.icon.replaceChildren(createSubSkillIcon(sid));
            b.el.setAttribute('aria-label', t(`subSkill.${sid}`));
          }
          setCooldown(b, me.subSkills.cooldowns[idx], TAM_LO_SUB_SKILLS[sid].cooldownTicks);
        }
      }
    },
    setPaused(p: boolean): void {
      paused = p;
      if (p) {
        endStick();
        fingers.clear();
        arrowPtrId = null;
        arrowBtn = null;
        arrowDragging = false;
        cancelEl.className = 'tc-cancel';
        opts.onWardRelease(false);
        opts.onArrowRelease?.(false);
      }
      root.classList.toggle('off', p || !active);
    },
    dispose(): void {
      endStick();
      abort.abort();
      root.remove();
      rotate.remove();
      minimapEl()?.classList.remove('tc-big');
      style.remove();
      html.classList.remove('touch-ui', 'touch-match', 'touch-tamlo');
      html.style.removeProperty('--k');
    },
  };
}

function isFinger(e: PointerEvent): boolean {
  return e.pointerType === 'touch';
}

function capture(el: HTMLElement, id: number): void {
  try {
    el.setPointerCapture(id);
  } catch {
    // Synthetic pointers (tests) cannot be captured.
  }
}
