/**
 * 28 Tam Lộ minimap left-button gesture: a short click orders a move, a hold pans the camera.
 *
 * - Alive: press + release within `holdMs` (200ms) without leaving the minimap -> `onClick(point)` (move order).
 *   Holding >= `holdMs` -> pan mode: `onLook(point)` now and on every move inside the minimap (as long as the button is
 *   held). Release, or leaving the minimap, ends the pan (`onRelease`: the camera follows the hero again). No move order.
 * - Dead: any press looks at that point at once (`onLook`), dragging while held follows; the camera stays there after
 *   release (a new click looks elsewhere). The owner calls `endDeadLook()` on respawn (-> `onRelease`).
 *
 * Pure: time comes from the caller (ms), no DOM; the minimap feeds it pointer events and a per-frame `tick`.
 */
export interface MinimapGesturePoint {
  readonly x: number;
  readonly z: number;
}

export type MinimapGestureMode = 'idle' | 'pending' | 'pan' | 'deadLook' | 'ended';

export interface MinimapGestureCallbacks {
  readonly onClick: (p: MinimapGesturePoint) => void;
  readonly onLook: (p: MinimapGesturePoint) => void;
  readonly onRelease: () => void;
}

export interface MinimapGesture {
  down(nowMs: number, p: MinimapGesturePoint, dead: boolean): void;
  move(nowMs: number, p: MinimapGesturePoint, inside: boolean): void;
  up(nowMs: number, p: MinimapGesturePoint, inside: boolean): void;
  /** Per-frame: turns a held press into a pan once `holdMs` passed (no pointer move needed). */
  tick(nowMs: number): void;
  /** Respawn: drop a dead look (the camera follows the hero again). */
  endDeadLook(): void;
  /** Pointer lost (blur / cancel): end any pan. */
  cancel(): void;
  mode(): MinimapGestureMode;
  /** True while the camera is driven by the minimap (pan or dead look). */
  isLooking(): boolean;
}

export const TAM_LO_MINIMAP_HOLD_MS = 200;

export function createMinimapGesture(cb: MinimapGestureCallbacks, holdMs = TAM_LO_MINIMAP_HOLD_MS): MinimapGesture {
  let mode: MinimapGestureMode = 'idle';
  let downAt = 0;
  let last: MinimapGesturePoint = { x: 0, z: 0 };
  /** Dead look kept after the button is released. */
  let deadLookHeld = false;
  let deadLookActive = false;

  const startPan = (): void => {
    mode = 'pan';
    cb.onLook(last);
  };
  const endPan = (): void => {
    mode = 'ended';
    cb.onRelease();
  };

  return {
    down(nowMs, p, dead) {
      last = p;
      downAt = nowMs;
      if (dead) {
        mode = 'deadLook';
        deadLookHeld = true;
        deadLookActive = true;
        cb.onLook(p);
        return;
      }
      if (deadLookActive) {
        // alive again but the owner did not end the dead look yet: end it now
        deadLookActive = false;
        cb.onRelease();
      }
      mode = 'pending';
    },
    move(nowMs, p, inside) {
      if (mode === 'pending') {
        if (!inside) {
          mode = 'ended'; // left the minimap before the hold: neither a click nor a pan
          return;
        }
        last = p;
        if (nowMs - downAt >= holdMs) startPan();
      } else if (mode === 'pan') {
        if (!inside) {
          endPan();
          return;
        }
        last = p;
        cb.onLook(p);
      } else if (mode === 'deadLook' && deadLookHeld && inside) {
        last = p;
        cb.onLook(p);
      }
    },
    up(nowMs, p, inside) {
      if (mode === 'pending') {
        mode = 'idle';
        // a hold (>= holdMs) that no frame turned into a pan yet is not a click either
        if (inside && nowMs - downAt < holdMs) cb.onClick(p);
        return;
      }
      if (mode === 'pan') {
        mode = 'idle';
        cb.onRelease();
        return;
      }
      if (mode === 'deadLook') {
        deadLookHeld = false;
        mode = 'idle';
        return;
      }
      mode = 'idle';
    },
    tick(nowMs) {
      if (mode === 'pending' && nowMs - downAt >= holdMs) startPan();
    },
    endDeadLook() {
      deadLookHeld = false;
      if (!deadLookActive) return;
      deadLookActive = false;
      if (mode === 'deadLook') mode = 'idle';
      cb.onRelease();
    },
    cancel() {
      if (mode === 'pan') endPan();
      else if (mode === 'pending') mode = 'ended';
      deadLookHeld = false;
    },
    mode: () => mode,
    isLooking: () => mode === 'pan' || deadLookActive,
  };
}
