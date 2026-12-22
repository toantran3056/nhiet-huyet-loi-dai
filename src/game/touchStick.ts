import { traceTamLoSegment } from '../sim/tamLo/nav';
import type { FighterState, World } from '../sim/types';

/** The hero is sent this far ahead (m) of where he is; re-sent while the stick is held. */
export const STICK_LOOKAHEAD_M = 3;
export const STICK_INTERVAL_TICKS = 6;
/** After an attack / skill button, a stick that was already held waits this long for the cast to begin. */
export const STICK_YIELD_TICKS = 24;
/** Turning the held stick this far counts as a new, deliberate move order. */
export const STICK_FLICK_RAD = Math.PI / 3;

export interface TouchStick {
  /** World direction (any length) while held, null when released. */
  set(dir: { readonly x: number; readonly z: number } | null): void;
  /** An attack / skill button was pressed. */
  onAction(): void;
  /** Move point to send this tick, or null. */
  step(world: World, me: FighterState, tick: number): { readonly x: number; readonly z: number } | null;
  isHeld(): boolean;
  reset(): void;
}

/** Point ahead of the hero in that direction; in Tam Lộ it stops at walls and slides along them instead of pathing around. */
export function stickMovePoint(
  tamLo: boolean,
  from: { readonly x: number; readonly z: number },
  dir: { readonly x: number; readonly z: number },
): { x: number; z: number } {
  const at = (rad: number): { x: number; z: number } => {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return { x: from.x + (dir.x * c - dir.z * s) * STICK_LOOKAHEAD_M, z: from.z + (dir.x * s + dir.z * c) * STICK_LOOKAHEAD_M };
  };
  const ahead = at(0);
  if (!tamLo) return ahead;
  for (const deg of [0, 25, -25, 50, -50, 75, -75]) {
    const to = at((deg * Math.PI) / 180);
    const end = traceTamLoSegment(from.x, from.z, to.x, to.z);
    if (Math.hypot(end.x - from.x, end.z - from.z) >= 0.6) return end;
  }
  return traceTamLoSegment(from.x, from.z, ahead.x, ahead.z);
}

/**
 * Joystick -> `move` orders. Moving during a cast means something in this game (it cancels the cast, or is a "kẹp chiêu" when
 * timed right), so a stick that is simply still held when an attack starts stays quiet until the cast is over. Pushing the stick
 * anew, or turning it sharply, is deliberate and goes out at once.
 */
export function createTouchStick(): TouchStick {
  let dir: { x: number; z: number } | null = null;
  let deliberate = false;
  let sentAngle = Number.NaN;
  let lastTick = -999;
  let latestTick = 0;
  let yieldUntil = -1;
  let walking = false;
  let stopPending = false;

  return {
    set(next) {
      if (!next) {
        if (dir && walking) stopPending = true;
        dir = null;
        deliberate = false;
        sentAngle = Number.NaN;
        return;
      }
      const len = Math.hypot(next.x, next.z);
      if (len < 1e-6) return;
      const angle = Math.atan2(next.z, next.x);
      if (!dir) deliberate = true;
      else if (!Number.isNaN(sentAngle)) {
        const turn = Math.abs(Math.atan2(Math.sin(angle - sentAngle), Math.cos(angle - sentAngle)));
        if (turn >= STICK_FLICK_RAD) deliberate = true;
      }
      dir = { x: next.x / len, z: next.z / len };
      stopPending = false;
    },
    onAction() {
      yieldUntil = latestTick + STICK_YIELD_TICKS;
      deliberate = false;
      walking = false;
      stopPending = false;
      if (dir) sentAngle = Math.atan2(dir.z, dir.x);
    },
    step(world, me, tick) {
      latestTick = tick;
      if (me.cast) yieldUntil = -1;
      if (stopPending) {
        stopPending = false;
        walking = false;
        return me.cast ? null : { x: me.x, z: me.z };
      }
      if (!dir) return null;
      if (!deliberate && (me.cast || tick < yieldUntil || tick - lastTick < STICK_INTERVAL_TICKS)) return null;
      deliberate = false;
      yieldUntil = -1;
      lastTick = tick;
      walking = true;
      sentAngle = Math.atan2(dir.z, dir.x);
      return stickMovePoint(world.config.mode === 'tamLo', me, dir);
    },
    isHeld: () => dir !== null,
    reset() {
      dir = null;
      deliberate = false;
      walking = false;
      stopPending = false;
      yieldUntil = -1;
      sentAngle = Number.NaN;
    },
  };
}
