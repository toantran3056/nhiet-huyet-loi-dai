import { t } from '../i18n';
import type { AudioEngineHandle } from './engine';

export interface AudioToggleUiHandle {
  readonly button: HTMLButtonElement;
  dispose(): void;
}

function createSpeakerSvg(muted: boolean): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '17');
  svg.setAttribute('height', '17');
  svg.style.flexShrink = '0';

  const body = document.createElementNS(svgNS, 'path');
  body.setAttribute('d', 'M3 7.5h3.6l4.6-3.7v12.4l-4.6-3.7H3z');
  body.setAttribute('fill', muted ? '#94a3b8' : '#fde68a');
  svg.appendChild(body);

  if (muted) {
    const cross = document.createElementNS(svgNS, 'path');
    cross.setAttribute('d', 'M13.5 7l4 6m0-6l-4 6');
    cross.setAttribute('stroke', '#f87171');
    cross.setAttribute('stroke-width', '2');
    cross.setAttribute('stroke-linecap', 'round');
    svg.appendChild(cross);
  } else {
    const wave1 = document.createElementNS(svgNS, 'path');
    wave1.setAttribute('d', 'M13.3 7.2a4.2 4.2 0 0 1 0 5.6');
    wave1.setAttribute('fill', 'none');
    wave1.setAttribute('stroke', '#93c5fd');
    wave1.setAttribute('stroke-width', '1.8');
    wave1.setAttribute('stroke-linecap', 'round');

    const wave2 = document.createElementNS(svgNS, 'path');
    wave2.setAttribute('d', 'M15.6 5.1a7.1 7.1 0 0 1 0 9.8');
    wave2.setAttribute('fill', 'none');
    wave2.setAttribute('stroke', '#fde68a');
    wave2.setAttribute('stroke-width', '1.8');
    wave2.setAttribute('stroke-linecap', 'round');
    svg.append(wave1, wave2);
  }

  return svg;
}

/**
 * Mounts a compact bottom-right speaker toggle button + keyboard shortcut (`M`)
 * synced with `AudioEngineHandle` mute state & `localStorage`.
 */
export function createAudioToggleButton(
  container: HTMLElement,
  engine: AudioEngineHandle
): AudioToggleUiHandle {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.testid = 'audio-toggle-btn';
  Object.assign(button.style, {
    position: 'fixed',
    bottom: '10px',
    right: '14px',
    zIndex: '1005',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 10px',
    borderRadius: '8px',
    border: '1px solid rgba(251, 191, 36, 0.45)',
    backgroundColor: 'rgba(15, 23, 42, 0.86)',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    fontSize: '12px',
    fontWeight: '700',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
    userSelect: 'none',
  });

  const iconSlot = document.createElement('span');
  iconSlot.style.display = 'inline-flex';
  iconSlot.style.alignItems = 'center';

  const keyTag = document.createElement('span');
  keyTag.textContent = 'M';
  Object.assign(keyTag.style, {
    fontSize: '11px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    padding: '1px 5px',
    borderRadius: '4px',
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    color: '#cbd5e1',
  });

  button.append(iconSlot, keyTag);

  const syncVisual = (muted: boolean): void => {
    const label = muted ? t('audio.unmute') : t('audio.mute');
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', muted ? 'true' : 'false');
    button.dataset.muted = muted ? 'true' : 'false';
    button.style.borderColor = muted ? 'rgba(148, 163, 184, 0.35)' : 'rgba(251, 191, 36, 0.55)';
    iconSlot.replaceChildren(createSpeakerSvg(muted));
  };

  syncVisual(engine.isMuted());
  const unsubscribe = engine.subscribe(syncVisual);

  const onClick = (): void => {
    engine.unlock();
    engine.toggleMuted();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'm' || e.key === 'M') {
      engine.unlock();
      engine.toggleMuted();
    }
  };

  button.addEventListener('click', onClick);
  window.addEventListener('keydown', onKeyDown);
  container.appendChild(button);

  return {
    button,
    dispose(): void {
      unsubscribe();
      button.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKeyDown);
      button.remove();
    },
  };
}
