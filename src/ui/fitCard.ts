/** Below this the text is unreadable, so the card scrolls instead of shrinking further. */
const MIN_SCALE = 0.5;

/** The size that fills the available height: `heightAt(width)` is the unscaled height the card has at that width. */
export function pickFit(
  availW: number,
  availH: number,
  naturalW: number,
  heightAt: (width: number) => number
): { readonly scale: number; readonly width: number } {
  const widthAt = (s: number): number => Math.max(naturalW, availW / s);
  const clamp = (s: number): number => Math.min(1, Math.max(MIN_SCALE, s));
  let scale = clamp(Math.min(availH / heightAt(naturalW), availW / naturalW));
  // A wider card wraps less and gets lower, which leaves room for bigger text.
  let top = clamp(Math.min(availH / heightAt(widthAt(scale)), availW / naturalW));
  for (let i = 0; i < 5 && top - scale > 0.01; i += 1) {
    const s = i === 0 ? top : (scale + top) / 2;
    if (heightAt(widthAt(s)) * s <= availH + 0.5) scale = s;
    else top = s;
  }
  return { scale, width: Math.min(widthAt(scale), availW / scale) };
}

/**
 * Shrinks `card` (centred in the full-screen `backdrop`) so that all of it, buttons included, is on screen on every device.
 * A card that already fits keeps its normal look.
 */
export function fitCard(backdrop: HTMLElement, card: HTMLElement): void {
  const st = card.style;
  st.width = '';
  st.scale = '';
  st.flexShrink = '';
  st.maxHeight = 'none';
  const naturalW = card.offsetWidth;
  if (!(naturalW > 0)) return;
  const cs = getComputedStyle(backdrop);
  const px = (v: string): number => parseFloat(v) || 0;
  const availW = backdrop.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  const availH = backdrop.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
  if (availW <= 0 || availH <= 0) return;
  if (card.offsetHeight <= availH + 1 && naturalW <= availW + 1) return;

  st.flexShrink = '0';
  const heightAt = (width: number): number => {
    st.width = `${width}px`;
    return Math.max(1, card.offsetHeight);
  };
  const { scale, width } = pickFit(availW, availH, naturalW, heightAt);
  st.width = `${width}px`;
  st.maxHeight = `${availH / scale}px`;
  st.overflowY = 'auto';
  st.touchAction = 'pan-y';
  // The separate `scale` property leaves the opening animation (which owns `transform`) alone.
  if (scale < 1) st.scale = String(scale);
}

/** Fits the card now and again whenever the screen changes. Returns the function that stops it. */
export function keepCardFitted(backdrop: HTMLElement, card: HTMLElement): () => void {
  const fit = (): void => fitCard(backdrop, card);
  fit();
  window.addEventListener('resize', fit);
  // Text gets its final size once the game's fonts are in.
  void document.fonts?.ready.then(() => backdrop.isConnected && fit());
  return () => window.removeEventListener('resize', fit);
}
