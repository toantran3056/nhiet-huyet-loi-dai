const MIN_ZOOM = 0.55;
const STEP = 0.03;

/**
 * 106: shrinks what is inside a side panel just enough that the panel needs no vertical scrollbar. The text reflows at the
 * smaller size (CSS `zoom`), so a little shrinking gains a lot of height. Below MIN_ZOOM the panel may scroll.
 */
export function fitPanel(panel: HTMLElement): void {
  if (!(panel.clientHeight > 0)) return;
  const items = (Array.from(panel.children) as HTMLElement[]).filter(
    (c) => c.dataset.nofit === undefined && getComputedStyle(c).position !== 'absolute'
  );
  const set = (z: number): void => {
    for (const c of items) c.style.setProperty('zoom', z === 1 ? '' : String(z));
  };
  set(1);
  for (let z = 1; z > MIN_ZOOM && panel.scrollHeight > panel.clientHeight + 1; ) {
    z = Math.max(MIN_ZOOM, z - STEP);
    set(z);
  }
}

/** Fits the panels now and after every resize, font load or change of their content. Returns the function that stops it. */
export function keepPanelsFitted(...panels: HTMLElement[]): () => void {
  if (typeof requestAnimationFrame === 'undefined') return () => undefined;
  let raf = 0;
  const run = (): void => {
    raf = 0;
    for (const p of panels) if (p.isConnected) fitPanel(p);
  };
  const queue = (): void => {
    if (!raf) raf = requestAnimationFrame(run);
  };
  queue();
  window.addEventListener('resize', queue);
  void document.fonts?.ready.then(queue);
  // Only text and node changes: the zoom written above is an attribute, so this cannot loop.
  const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(queue);
  for (const p of panels) mo?.observe(p, { childList: true, characterData: true, subtree: true });
  return () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize', queue);
    mo?.disconnect();
  };
}
