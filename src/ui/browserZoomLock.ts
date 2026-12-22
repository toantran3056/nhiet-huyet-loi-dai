const DOUBLE_TAP_MS = 400;
const TAP_MOVE_PX = 14;

/** The page is currently magnified by the browser itself (double tap / pinch). */
export function isBrowserZoomed(): boolean {
  return typeof window !== 'undefined' && (window.visualViewport?.scale ?? 1) > 1.01;
}

/**
 * Phones: stops the browser's own double-tap and pinch zoom, which iPhones keep even with `user-scalable=no`. If the page is
 * magnified anyway, the viewport is reset and pinching is left alone so the player can always get back out.
 * Buttons keep working on fast double taps. Returns the function that removes the lock.
 */
export function lockBrowserZoom(): () => void {
  const abort = new AbortController();
  const opts = { passive: false, capture: true, signal: abort.signal } as const;
  const style = document.createElement('style');
  style.textContent = ':where(html,html *){touch-action:manipulation}';
  document.head.prepend(style);

  let start: { x: number; y: number } | null = null;
  let lastTapAt = -10_000;
  const block = (e: Event): void => {
    if (e.cancelable && !isBrowserZoomed()) e.preventDefault();
  };
  document.addEventListener(
    'touchstart',
    (e) => {
      const p = e.changedTouches[0];
      start = p ? { x: p.clientX, y: p.clientY } : null;
      if (e.touches.length > 1) block(e);
    },
    opts,
  );
  document.addEventListener('touchmove', (e) => e.touches.length > 1 && block(e), opts);
  document.addEventListener(
    'touchend',
    (e) => {
      const p = e.changedTouches[0];
      const tapped = !!p && !!start && Math.hypot(p.clientX - start.x, p.clientY - start.y) <= TAP_MOVE_PX;
      const now = performance.now();
      const second = now - lastTapAt < DOUBLE_TAP_MS;
      lastTapAt = tapped ? now : -10_000;
      if (!tapped || !second || !e.cancelable || isBrowserZoomed()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input,textarea,select,label')) return;
      // Cancelling the touch also cancels its click, so a button gets it by hand.
      e.preventDefault();
      target?.closest<HTMLElement>('button,a,[role=button]')?.click();
    },
    opts,
  );
  // Safari only: its pinch gesture events.
  for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, block, opts);

  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  let resetTimer = 0;
  window.visualViewport?.addEventListener(
    'resize',
    () => {
      window.clearTimeout(resetTimer);
      if (!meta || !isBrowserZoomed()) return;
      resetTimer = window.setTimeout(() => {
        // Rewriting the tag makes the browser apply scale 1 again.
        const content = meta.content;
        meta.content = `${content}, minimum-scale=1.0`;
        window.setTimeout(() => {
          meta.content = content;
        }, 80);
      }, 250);
    },
    { signal: abort.signal },
  );
  return () => {
    window.clearTimeout(resetTimer);
    abort.abort();
    style.remove();
  };
}
