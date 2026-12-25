import type { ArenaSceneHandle, SceneProbe } from '../render';

/**
 * "Đo máy": runs inside a real match on the player's own device. Leaves out one part of the picture at a time for a few seconds
 * and shows what each part costs, so slowness is measured where it happens instead of guessed from a computer.
 */
const STEPS: ReadonlyArray<{ readonly label: string; readonly probe: SceneProbe | null; readonly hideHud?: boolean }> = [
  { label: 'Bình thường', probe: null },
  { label: 'Nửa độ nét', probe: 'half' },
  { label: 'Ẩn giao diện', probe: null, hideHud: true },
  { label: 'Ẩn nhân vật', probe: 'noActors' },
  { label: 'Ẩn cảnh', probe: 'noArena' },
  { label: 'Không vẽ 3D', probe: 'noScene' },
  { label: 'Bình thường (lần 2)', probe: null },
];
const SETTLE_MS = 1200;
const SAMPLE_MS = 3000;

let requested = false;
/** Asked for in Settings; the match on screen picks it up at its next frame. */
export function requestPerfProbe(): void {
  requested = true;
}

/** Average frame rate, the slow frames (95th percentile) and the average time the game itself worked per frame. */
export function summarizeFrames(gaps: readonly number[], work: readonly number[]): { fps: number; p95: number; work: number } {
  if (gaps.length === 0) return { fps: 0, p95: 0, work: 0 };
  const sum = (a: readonly number[]): number => a.reduce((s, v) => s + v, 0);
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    fps: (1000 * gaps.length) / sum(gaps),
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!,
    work: sum(work) / Math.max(1, work.length),
  };
}

export interface PerfProbeHandle {
  /** Once per drawn frame of the match; `workMs`: how long the game's own code took. */
  frame(workMs: number): void;
  dispose(): void;
}

export function createPerfProbe(container: HTMLElement, scene: ArenaSceneHandle, mode: string): PerfProbeHandle {
  let panel: HTMLElement | null = null;
  let step = -1;
  let stepStart = 0;
  let last = 0;
  let gaps: number[] = [];
  let work: number[] = [];
  let lines: string[] = [];
  let head = '';
  const hidden: HTMLElement[] = [];

  const showHud = (): void => {
    for (const el of hidden.splice(0)) el.style.visibility = '';
  };
  const stop = (): void => {
    if (step < 0) return;
    step = -1;
    scene.setProbe(null);
    showHud();
  };
  const close = (): void => {
    stop();
    panel?.remove();
    panel = null;
  };

  const enter = (i: number, now: number): void => {
    step = i;
    stepStart = now;
    gaps = [];
    work = [];
    const s = STEPS[i]!;
    showHud();
    scene.setProbe(s.probe, true);
    if (s.hideHud) {
      for (const el of Array.from(container.children)) {
        if (!(el instanceof HTMLElement) || el === panel || el === scene.domElement || el.style.visibility) continue;
        el.style.visibility = 'hidden';
        hidden.push(el);
      }
    }
    if (panel) panel.textContent = `Đang đo ${i + 1}/${STEPS.length}: ${s.label}\nĐứng yên, đừng chạm màn hình`;
  };

  const begin = (now: number): void => {
    close();
    lines = [];
    panel = document.createElement('div');
    panel.dataset.testid = 'perf-probe';
    Object.assign(panel.style, {
      position: 'fixed',
      left: '50%',
      top: '12%',
      transform: 'translateX(-50%)',
      padding: '10px 14px',
      font: '600 14px/1.5 ui-monospace, Consolas, monospace',
      color: '#fff',
      background: '#10151d',
      border: '1px solid #c9a24b',
      borderRadius: '8px',
      whiteSpace: 'pre',
      zIndex: '99999',
    } satisfies Partial<CSSStyleDeclaration>);
    panel.addEventListener('click', () => {
      if (step < 0) close();
    });
    container.appendChild(panel);
    const gl = scene.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 60);
    const ds = scene.domElement.dataset;
    const nav = navigator as { deviceMemory?: number; hardwareConcurrency?: number };
    head =
      `ĐO MÁY · ${mode} · mức ${scene.getQuality()} · ${ds.drawingBuffer} (màn ${window.innerWidth}x${window.innerHeight} x${window.devicePixelRatio})\n` +
      `${gpu} · ${nav.hardwareConcurrency ?? '?'} nhân · RAM ${nav.deviceMemory ?? '?'}`;
    enter(0, now);
  };

  return {
    frame(workMs): void {
      const now = performance.now();
      const gap = now - last;
      last = now;
      if (requested) {
        requested = false;
        begin(now);
        return;
      }
      if (step < 0 || gap > 1000) return;
      if (now - stepStart < SETTLE_MS) return;
      gaps.push(gap);
      work.push(workMs);
      if (now - stepStart < SETTLE_MS + SAMPLE_MS) return;
      const r = summarizeFrames(gaps, work);
      if (step === 0) head += `\n${scene.getDrawCalls()} lượt vẽ · ${Math.round(scene.getTriangles() / 1000)} nghìn tam giác`;
      lines.push(`${STEPS[step]!.label.padEnd(20)} ${r.fps.toFixed(0).padStart(3)} FPS  chậm ${r.p95.toFixed(0).padStart(3)}ms  xử lý ${r.work.toFixed(1).padStart(5)}ms`);
      if (step + 1 < STEPS.length) enter(step + 1, now);
      else {
        stop();
        if (panel) panel.textContent = `${head}\n\n${lines.join('\n')}\n\nChụp màn hình bảng này. Chạm vào bảng để đóng.`;
      }
    },
    dispose: close,
  };
}
