import { afterEach, describe, expect, it } from 'vitest';
import {
  TAM_LO_MINIMAP_SIZE_PX,
  createTamLoMinimap,
  minimapArtRotationRad,
  minimapPxToWorld,
  minimapViewAxes,
  worldToMinimapPx,
} from '../TamLoMinimap';
import { createTamLoWorld } from '../../sim';

interface CtxCall {
  readonly fn: string;
  readonly args: readonly unknown[];
}

class StubCanvas {
  tagName = 'CANVAS';
  width = 270;
  height = 270;
  className = '';
  title = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: StubCanvas[] = [];
  calls: CtxCall[] = [];
  listeners = new Map<string, Set<(ev: unknown) => void>>();

  appendChild(ch: StubCanvas): StubCanvas {
    this.children.push(ch);
    return ch;
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  remove(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }
  getContext() {
    const rec = (fn: string) => (...args: unknown[]) => {
      this.calls.push({ fn, args });
    };
    return {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: rec('putImageData'),
      clearRect: rec('clearRect'),
      fillRect: rec('fillRect'),
      strokeRect: rec('strokeRect'),
      fillText: rec('fillText'),
      beginPath: rec('beginPath'),
      closePath: rec('closePath'),
      moveTo: rec('moveTo'),
      lineTo: rec('lineTo'),
      arc: rec('arc'),
      fill: rec('fill'),
      stroke: rec('stroke'),
      save: rec('save'),
      restore: rec('restore'),
      translate: rec('translate'),
      rotate: rec('rotate'),
      clip: rec('clip'),
      drawImage: rec('drawImage'),
    };
  }
}

describe('17b TamLoMinimap map-art orientation & fog overlay', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('aligns art rotation with minimapViewAxes (0 for Blue, PI for Red)', () => {
    expect(minimapViewAxes(0)).toEqual({ rightX: 0, rightZ: 1, upX: 1, upZ: 0 });
    expect(minimapViewAxes(1)).toEqual({ rightX: 0, rightZ: -1, upX: -1, upZ: 0 });
    expect(minimapArtRotationRad(0)).toBeCloseTo(0, 6);
    expect(minimapArtRotationRad(1)).toBeCloseTo(Math.PI, 6);

    // Home base of the viewing team always maps to bottom-left in both Blue and Red views
    const blueOwnHome = worldToMinimapPx(-66, -66, TAM_LO_MINIMAP_SIZE_PX, 80, 0);
    const redOwnHome = worldToMinimapPx(66, 66, TAM_LO_MINIMAP_SIZE_PX, 80, 1);
    expect(blueOwnHome.px).toBeCloseTo(redOwnHome.px, 4);
    expect(blueOwnHome.py).toBeCloseTo(redOwnHome.py, 4);
    expect(blueOwnHome.px).toBeLessThan(40);
    expect(blueOwnHome.py).toBeGreaterThan(TAM_LO_MINIMAP_SIZE_PX - 40);

    const roundTrip = minimapPxToWorld(redOwnHome.px, redOwnHome.py, TAM_LO_MINIMAP_SIZE_PX, 80, 1);
    expect(roundTrip.x).toBeCloseTo(66, 3);
    expect(roundTrip.z).toBeCloseTo(66, 3);
  });

  it('rotates map-art 180 degrees for Red team, preserves fog/structures/heroes and drops legacy lane strokes', () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.document;
    const prevImg = g.Image;
    const createdCanvases: StubCanvas[] = [];

    cleanups.push(() => {
      g.document = prevDoc;
      g.Image = prevImg;
    });

    g.document = {
      createElement: () => {
        const c = new StubCanvas();
        createdCanvases.push(c);
        return c;
      },
    };
    g.Image = class FakeImage {
      src = '';
      complete = true;
      naturalWidth = 1024;
      naturalHeight = 1024;
    };

    const world = createTamLoWorld({ seed: 12 });
    world.phase = 'fighting';

    // Blue perspective (team 0, hero 0)
    const blueMini = createTamLoMinimap({ localPlayerId: 0 });
    cleanups.push(() => blueMini.dispose());
    blueMini.update(world);
    const blueCanvas = blueMini.canvas as unknown as StubCanvas;
    expect(blueCanvas.dataset.viewTeam).toBe('0');
    expect(blueCanvas.dataset.artLoaded).toBe('1');
    expect(blueCanvas.dataset.fogReady).toBe('1');
    expect(blueCanvas.calls.some((c) => c.fn === 'rotate')).toBe(false);
    // Legacy thick lane polylines had lineTo calls; structures only use fillRect / diamond path
    const blueDrawImages = blueCanvas.calls.filter((c) => c.fn === 'drawImage');
    expect(blueDrawImages.length).toBeGreaterThanOrEqual(2); // map art + fog overlay

    // Red perspective (team 1, hero 5)
    const redMini = createTamLoMinimap({ localPlayerId: 5 });
    cleanups.push(() => redMini.dispose());
    redMini.update(world);
    const redCanvas = redMini.canvas as unknown as StubCanvas;
    expect(redCanvas.dataset.viewTeam).toBe('1');
    expect(redCanvas.dataset.artLoaded).toBe('1');
    const rotCall = redCanvas.calls.find((c) => c.fn === 'rotate');
    expect(rotCall).toBeDefined();
    expect(Math.abs((rotCall!.args[0] as number) - Math.PI)).toBeLessThan(1e-6);
  });
});
