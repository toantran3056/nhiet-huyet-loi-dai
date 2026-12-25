import type { RenderQuality } from './post';

/** What the player picks in Settings: a fixed preset, or 'auto' (the game follows the machine's frame rate). */
export type QualitySetting = RenderQuality | 'auto';

export function isQualitySetting(v: unknown): v is QualitySetting {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'auto';
}

export interface AdaptiveQuality {
  readonly preset: RenderQuality;
  /** Multiplier on the preset's pixel ratio (1 = full). */
  readonly scale: number;
  /** Picks a setting and starts over ('auto' begins at `autoStart`, or where it began the last time). */
  reset(setting: QualitySetting, autoStart?: RenderQuality): void;
  /** The graphics context was taken away: continue on the lightest preset ('auto' only; a fixed preset stays). True when it changed. */
  dropToLow(): boolean;
  /** Feed one frame; true when `preset` or `scale` changed. A fixed preset never changes; its sharpness may (`flexFixed`). */
  step(dt: number): boolean;
}

const MIN_SCALE = 0.7;
const SLOW_FRAME_SEC = 1 / 40;
/** Playable but not smooth (under ~50 fps): gives up some sharpness for it, never an effects preset. */
const UNSMOOTH_FRAME_SEC = 1 / 50;
/** Lowest resolution that is given up for smoothness alone. */
const UNSMOOTH_MIN_SCALE = 0.8;
/** Longer gaps are a covered / background window (browsers throttle it to ~1 fps), not a slow machine. */
const MAX_FRAME_SEC = 0.6;
/** Under ~22 fps small steps take too long: straight to the lowest resolution, then to the lighter presets. */
const VERY_SLOW_FRAME_SEC = 1 / 22;
/** A few long frames (something loading) are not a slow machine. */
const VERY_SLOW_FRAMES = 12;
const FAST_FRAME_SEC = 0.0182; // ~55 fps

/**
 * 'auto' starts at `autoStart` (high on computers, lower on phones). Under ~40 fps for 2 s the resolution drops in 0.1 steps (floor 0.7x); if that is not enough
 * (a very slow machine goes there at once) the effects preset drops high -> medium -> low. Resolution climbs back in 0.05 steps after 5 s above ~55 fps; a level that
 * bounced back down quickly is a ceiling for 60 s so it cannot oscillate. A dropped preset stays down until the setting is
 * picked again or the page reloads (switching presets recompiles shaders, which is itself a hitch).
 *
 * `flexFixed` (touch devices): a preset the player picked keeps all its effects, but gives up some sharpness while the
 * device cannot keep up, down to the same floor.
 */
export function createAdaptiveQuality(initial: QualitySetting, autoStart: RenderQuality = 'high', flexFixed = false): AdaptiveQuality {
  let auto = false;
  let preset: RenderQuality = 'high';
  let scale = 1;
  let ceiling = 1;
  let ceilingTimer = 0;
  let ema = 1 / 60;
  let slow = 0;
  let unsmooth = 0;
  let verySlowFrames = 0;
  let fast = 0;
  let cooldown = 0;
  let sinceRaise = 99;

  const reset = (setting: QualitySetting, nextStart: RenderQuality = autoStart): void => {
    autoStart = nextStart;
    auto = setting === 'auto';
    preset = setting === 'auto' ? autoStart : setting;
    scale = 1;
    ceiling = 1;
    ceilingTimer = 0;
    ema = 1 / 60;
    slow = 0;
    unsmooth = 0;
    verySlowFrames = 0;
    fast = 0;
    cooldown = 0;
    sinceRaise = 99;
  };
  reset(initial);

  const changed = (): true => {
    slow = 0;
    unsmooth = 0;
    fast = 0;
    cooldown = verySlowFrames >= VERY_SLOW_FRAMES ? 1.5 : 3;
    verySlowFrames = 0;
    ema = 1 / 45;
    return true;
  };

  return {
    get preset() {
      return preset;
    },
    get scale() {
      return scale;
    },
    reset,
    dropToLow(): boolean {
      if (!auto || preset === 'low') return false;
      preset = 'low';
      scale = 1;
      ceiling = 1;
      return changed();
    },
    step(dt): boolean {
      if ((!auto && !flexFixed) || dt <= 0 || dt > MAX_FRAME_SEC) return false;
      ema += (dt - ema) * 0.08;
      cooldown = Math.max(0, cooldown - dt);
      sinceRaise += dt;
      if (ceiling < 1) {
        ceilingTimer -= dt;
        if (ceilingTimer <= 0) ceiling = 1;
      }
      slow = ema > SLOW_FRAME_SEC ? slow + dt : 0;
      unsmooth = ema > UNSMOOTH_FRAME_SEC ? unsmooth + dt : 0;
      verySlowFrames = ema > VERY_SLOW_FRAME_SEC ? verySlowFrames + 1 : 0;
      fast = ema < FAST_FRAME_SEC ? fast + dt : 0;
      if (cooldown > 0) return false;
      if (slow >= 2) {
        if (scale > MIN_SCALE + 0.0001) {
          scale = verySlowFrames >= VERY_SLOW_FRAMES ? MIN_SCALE : Math.max(MIN_SCALE, scale - 0.1);
          if (sinceRaise < 10) {
            ceiling = scale;
            ceilingTimer = 60;
          }
          return changed();
        }
        if (!auto || preset === 'low') return false;
        // Medium keeps a reduced resolution (it may climb back); low already renders at 0.75x by itself.
        scale = preset === 'high' ? 0.8 : 1;
        preset = preset === 'high' ? 'medium' : 'low';
        ceiling = 1;
        return changed();
      }
      if (unsmooth >= 4 && scale > UNSMOOTH_MIN_SCALE + 0.001) {
        scale = Math.max(UNSMOOTH_MIN_SCALE, scale - 0.1);
        if (sinceRaise < 10) {
          ceiling = scale;
          ceilingTimer = 60;
        }
        return changed();
      }
      const top = Math.min(1, ceiling);
      if (fast >= 5 && scale < top - 0.001) {
        scale = Math.min(top, scale + 0.05);
        sinceRaise = 0;
        return changed();
      }
      return false;
    },
  };
}
