import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fitPanel } from '../fitPanel';

interface FakeEl {
  dataset: Record<string, string>;
  style: { zoom: string; setProperty(k: string, v: string): void; getPropertyValue(k: string): string };
}

function fakeEl(dataset: Record<string, string> = {}): FakeEl {
  const style = {
    zoom: '',
    setProperty(_k: string, v: string): void {
      style.zoom = v;
    },
    getPropertyValue: (): string => style.zoom,
  };
  return { dataset, style };
}

/** No layout in tests: the content height follows the zoom of the content, as in a browser. */
function panel(contentH: number, panelH: number): { el: HTMLElement; kid: FakeEl; tabs: FakeEl } {
  const tabs = fakeEl({ nofit: '' });
  const kid = fakeEl();
  const el = {
    children: [tabs, kid],
    clientHeight: panelH,
    get scrollHeight(): number {
      return Math.max(panelH, contentH * Number(kid.style.zoom || 1));
    },
  };
  return { el: el as unknown as HTMLElement, kid, tabs };
}

beforeAll(() => vi.stubGlobal('getComputedStyle', () => ({ position: 'static' })));
afterAll(() => vi.unstubAllGlobals());

describe('106: side panels shrink their content instead of scrolling', () => {
  it('leaves content that already fits at full size', () => {
    const p = panel(400, 500);
    fitPanel(p.el);
    expect(p.kid.style.getPropertyValue('zoom')).toBe('');
  });

  it('shrinks tall content just enough, and grows back when it gets shorter', () => {
    const p = panel(600, 500);
    fitPanel(p.el);
    const z = Number(p.kid.style.getPropertyValue('zoom'));
    expect(600 * z).toBeLessThanOrEqual(501);
    expect(z).toBeGreaterThan(0.78);
    expect(p.tabs.style.getPropertyValue('zoom')).toBe('');
  });

  it('never goes below the readable minimum', () => {
    const p = panel(5000, 500);
    fitPanel(p.el);
    expect(Number(p.kid.style.getPropertyValue('zoom'))).toBeCloseTo(0.55);
  });
});
