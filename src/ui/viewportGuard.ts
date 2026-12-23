import { isBrowserZoomed } from './browserZoomLock';

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const OFF_PX = 1.5;
const CHECK_MS = 400;
/** A finger landing this far (px) from where the page thinks it is means the page is drawn shifted. */
const TOUCH_OFF_PX = 20;
const MAX_REPAIRS = 3;

/** The picture does not cover the screen exactly (wrong size after a rotation, or moved aside by the notch area). */
export function boxDiffers(a: Box, b: Box): boolean {
  return (
    Math.abs(a.left - b.left) > OFF_PX ||
    Math.abs(a.top - b.top) > OFF_PX ||
    Math.abs(a.width - b.width) > OFF_PX ||
    Math.abs(a.height - b.height) > OFF_PX
  );
}

let probe: HTMLElement | null = null;

/**
 * The area the HUD is laid out in. iPhones may report an old `innerWidth` after a rotation. A fixed element left in the page may
 * keep an old size as well (seen on an iPhone: 59 px too narrow after the viewport tag changed), so it is added anew every time.
 */
export function screenBox(): Box {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
  }
  document.body.appendChild(probe);
  const r = probe.getBoundingClientRect?.();
  probe.remove();
  if (r && r.width > 1 && r.height > 1) return { left: r.left, top: r.top, width: r.width, height: r.height };
  return { left: 0, top: 0, width: window.innerWidth || 1, height: window.innerHeight || 1 };
}

const isStandaloneIos = (): boolean => (navigator as Navigator & { standalone?: boolean }).standalone === true;

/**
 * Keeps the picture, the buttons and the touch points on top of each other. Checks a few times per second and after every
 * rotation / return to the game; when something is off it refits the canvas and makes the browser lay the page out again.
 * Returns the function that stops it.
 */
export function guardViewport(canvas: HTMLElement, refit: () => void): () => void {
  const abort = new AbortController();
  const on = { signal: abort.signal, passive: true, capture: true } as const;
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number): void => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  };
  const pin = (left = 0, top = 0): void => {
    canvas.style.position = 'fixed';
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
  };
  pin();

  let repairs = 0;
  let relaying = false;
  /** Rewriting the viewport tag is the only way to make an iPhone recompute where the page sits on the screen. */
  const relayout = (): void => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    if (relaying || !meta || isBrowserZoomed()) return;
    relaying = true;
    const content = meta.content;
    meta.content = content.replace('viewport-fit=cover', 'viewport-fit=contain');
    later(() => {
      meta.content = content;
      relaying = false;
      window.scrollTo(0, 0);
      later(() => window.dispatchEvent(new Event('resize')), 120);
    }, 60);
  };
  const repair = (): void => {
    if (repairs >= MAX_REPAIRS || relaying) return;
    repairs += 1;
    relayout();
  };

  let lastBox = screenBox();
  const check = (): void => {
    if (document.hidden || relaying || isBrowserZoomed()) return;
    const scrolled = Math.abs(window.scrollX || 0) > OFF_PX || Math.abs(window.scrollY || 0) > OFF_PX;
    const vv = window.visualViewport;
    const panned = !!vv && (Math.abs(vv.offsetLeft) > OFF_PX || Math.abs(vv.offsetTop) > OFF_PX);
    if (scrolled || panned) {
      window.scrollTo(0, 0);
      if (panned) repair();
    }
    const box = screenBox();
    if (boxDiffers(canvas.getBoundingClientRect(), box)) {
      pin();
      refit();
      // Still beside the HUD: the browser itself moved it, so move it back by that much and ask for a new layout.
      const now = canvas.getBoundingClientRect();
      if (boxDiffers(now, box)) {
        pin(box.left - now.left, box.top - now.top);
        repair();
      }
    }
    // The HUD scales itself on this event, which iPhones sometimes do not send.
    if (boxDiffers(box, lastBox)) {
      lastBox = box;
      window.dispatchEvent(new Event('resize'));
    }
  };
  const poll = window.setInterval(check, CHECK_MS);

  const settle = (): void => {
    repairs = 0;
    for (const ms of [50, 350, 900]) later(check, ms);
    if (isStandaloneIos()) later(relayout, 500);
  };
  window.addEventListener('orientationchange', settle, on);
  window.addEventListener('pageshow', settle, on);
  if (isStandaloneIos()) later(relayout, 500);

  let offTouches = 0;
  window.addEventListener(
    'touchstart',
    (e) => {
      // An installed game fills the screen, so both coordinates must agree there; elsewhere browser bars come between them.
      const p = e.changedTouches[0];
      if (!p || !isStandaloneIos() || isBrowserZoomed()) return;
      offTouches = Math.abs(p.screenX - p.clientX) > TOUCH_OFF_PX ? offTouches + 1 : 0;
      if (offTouches >= 2) {
        offTouches = 0;
        repair();
      }
    },
    on,
  );
  return () => {
    window.clearInterval(poll);
    timers.forEach((id) => window.clearTimeout(id));
    abort.abort();
  };
}
