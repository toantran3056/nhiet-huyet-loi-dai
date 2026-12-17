/**
 * 21b: which base clip a fighter shows when it is not dead / celebrating / casting.
 *
 * Root cause of the "frozen pose sliding" (seen on Bách Phong bots, but generic): bots walk in short hops
 * (move 1-6 ticks, idle 1-2 ticks, move again). The presenter switched clips on the raw sim state every frame, so
 * every hop restarted the run clip at tick 0 (play('run') resets the action) and every 1-tick idle swapped to idle:
 * the legs never got past the first run frames while the body kept gliding.
 *
 * Fix: keep running through short idle gaps (`RUN_LINGER_SEC`) and while the rendered body is still visibly moving,
 * so the run clip keeps its phase; a real stop falls back to idle after the linger.
 */
export const RUN_LINGER_SEC = 0.2;
/** Rendered body speed (m/s) above which a fighter with an idle sim state still shows the run clip. */
export const RUN_RENDER_SPEED_MIN = 1.0;

export interface LocomotionState {
  /** Seconds the run clip may still be held after the sim state left move/chase. */
  runLinger: number;
}

export function createLocomotionState(): LocomotionState {
  return { runLinger: 0 };
}

/**
 * Pick 'run' or 'idle' for a non-casting, living fighter. `simMoving` = sim state is move/chase, `renderSpeed` = how
 * fast the drawn body moved this frame, `currentAnim` = clip on screen now (a clip other than run, e.g. 'hit', is
 * never overridden by the linger), `dt` = frame seconds.
 */
export function pickLocomotionClip(
  st: LocomotionState,
  simMoving: boolean,
  renderSpeed: number,
  currentAnim: string,
  dt: number,
): 'run' | 'idle' {
  if (simMoving) {
    st.runLinger = RUN_LINGER_SEC;
    return 'run';
  }
  if (currentAnim === 'run' && (st.runLinger > 0 || renderSpeed >= RUN_RENDER_SPEED_MIN)) {
    st.runLinger = Math.max(0, st.runLinger - Math.max(0, dt));
    return 'run';
  }
  st.runLinger = 0;
  return 'idle';
}
