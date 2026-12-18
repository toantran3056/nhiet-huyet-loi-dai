import type { NetDebugStats } from '../net/client';
import { getStatsOverlayEnabled, onStatsOverlayChange, setStatsOverlayEnabled } from './fxSettings';

/**
 * Small bottom-left readout (FPS, ping, rollbacks/s, resim depth, desyncs) for diagnosing lag.
 * Hidden by default; toggled in Settings or with F8 during a match. Refreshes 4×/s.
 */
export interface StatsOverlayHandle {
  update(fps: number, net: NetDebugStats | null): void;
  dispose(): void;
}

function color(v: number, warn: number, bad: number): string {
  return v >= bad ? '#f87171' : v >= warn ? '#fbbf24' : '#86efac';
}

export function createStatsOverlay(container: HTMLElement): StatsOverlayHandle {
  const el = document.createElement('div');
  el.dataset.testid = 'stats-overlay';
  Object.assign(el.style, {
    position: 'absolute',
    // 26b: stacked above the bottom-left mute pill (bottom 0.9rem, ~2.1rem tall) so they never overlap.
    left: '1rem',
    bottom: '3.5rem',
    padding: '3px 7px',
    font: '600 11px/1.35 ui-monospace, Consolas, monospace',
    color: '#e5e7eb',
    background: 'rgba(0,0,0,0.55)',
    borderRadius: '4px',
    pointerEvents: 'none',
    zIndex: '40',
    whiteSpace: 'nowrap',
  } satisfies Partial<CSSStyleDeclaration>);
  container.appendChild(el);

  let visible = getStatsOverlayEnabled();
  el.style.display = visible ? 'block' : 'none';
  const unsub = onStatsOverlayChange((on) => {
    visible = on;
    el.style.display = on ? 'block' : 'none';
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.code === 'Backquote' && !e.repeat) {
      e.preventDefault();
      setStatsOverlayEnabled(!getStatsOverlayEnabled());
    }
  };
  window.addEventListener('keydown', onKey);

  let lastMs = 0;
  return {
    update(fps, net) {
      if (!visible) return;
      const now = performance.now();
      if (now - lastMs < 250) return;
      lastMs = now;
      const f = Math.round(fps);
      let html = `<span style="color:${f < 25 ? '#f87171' : f < 45 ? '#fbbf24' : '#86efac'}">FPS ${f}</span>`;
      if (net) {
        const rtt = Math.round(net.rttMs);
        html +=
          ` · <span style="color:${color(rtt, 120, 250)}">Ping ${rtt}ms</span>` +
          ` · <span style="color:${color(net.rollbacksPerSec, 15, 40)}">Sửa ${net.rollbacksPerSec}/s</span>` +
          ` · <span style="color:${color(net.maxResimTicks, 8, 20)}">Tua ${net.maxResimTicks}</span>` +
          ` · <span style="color:${color(net.desyncCount, 1, 3)}">Lệch ${net.desyncCount}</span>`;
      }
      el.innerHTML = html;
    },
    dispose() {
      unsub();
      window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}
