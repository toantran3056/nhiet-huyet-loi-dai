// 101: last word on the walking orders of a hard Tam Lộ bot. Two parts of the brain that disagree (attack / retreat, go to the
// lane / stay back) used to win by turns, several times a second, and the bot trembled on one spot doing nothing useful.
// When the ordered direction keeps turning round, this picks one side and sticks to it for a while.
import type { Command, FighterState, World } from '../sim/types';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import { hypot2 } from '../sim/hypot';

/** This many about-turns within the window = undecided. */
const TURNS = 4;
const WINDOW_TICKS = 2.5 * TAM_LO_TICKS_PER_REAL_SEC;
const HOLD_TICKS = 2 * TAM_LO_TICKS_PER_REAL_SEC;
const MAX_HOLD_TICKS = 8 * TAM_LO_TICKS_PER_REAL_SEC;
/** Undecided again this soon after a hold: the next one lasts twice as long. */
const RELAPSE_TICKS = 6 * TAM_LO_TICKS_PER_REAL_SEC;
/** Direction changes of more than ~110 degrees count as an about-turn. */
const TURN_COS = -0.35;

export interface SettleContext {
  /** Visible enemy hero to fight when that is the better side, else null. */
  readonly foe: FighterState | null;
  /** Free damage skill for `foe` (used in its reach), or null while none is ready. */
  readonly skillId: string | null;
  /** Reach of that skill from centre to centre. */
  readonly reach: number;
  /** Our fountain: of two directions the one nearer to it is the retreat. */
  readonly home: { readonly x: number; readonly z: number };
  /** True when walking away from the enemy is right (low HP, outnumbered, under a tower). */
  readonly shouldLeave: boolean;
}

export interface MoveSettler {
  /** True while a choice is being held. */
  readonly holding: boolean;
  apply(world: World, self: FighterState, cmds: Command[], context: () => SettleContext): Command[];
}

export function createMoveSettler(): MoveSettler {
  let headX = 0;
  let headZ = 0;
  let destX = 0;
  let destZ = 0;
  let prevDestX = 0;
  let prevDestZ = 0;
  let turns: number[] = [];
  let mode: 'none' | 'fight' | 'walk' = 'none';
  let foeId = -1;
  let goalX = 0;
  let goalZ = 0;
  let holdUntil = -1;
  let holdTicks = HOLD_TICKS;
  let lastEnd = -1_000_000;

  const release = (now: number): void => {
    mode = 'none';
    turns = [];
    headX = 0;
    headZ = 0;
    lastEnd = now;
  };

  return {
    get holding() {
      return mode !== 'none';
    },
    apply(world, self, cmds, context): Command[] {
      const now = world.tick;
      if (self.hp <= 0 || self.recallTicks > 0) {
        if (mode !== 'none') release(now);
        turns = [];
        return cmds;
      }
      if (mode !== 'none' && now >= holdUntil) release(now);

      if (mode === 'none') {
        for (const c of cmds) {
          if (c.type !== 'move') continue;
          const dx = c.x - self.x;
          const dz = c.z - self.z;
          const l = hypot2(dx, dz);
          if (l < 0.3) continue;
          const nx = dx / l;
          const nz = dz / l;
          if ((headX !== 0 || headZ !== 0) && nx * headX + nz * headZ < TURN_COS) {
            turns.push(now);
            prevDestX = destX;
            prevDestZ = destZ;
          }
          headX = nx;
          headZ = nz;
          destX = c.x;
          destZ = c.z;
        }
        while (turns.length > 0 && turns[0]! < now - WINDOW_TICKS) turns.shift();
        if (turns.length < TURNS) return cmds;

        // Undecided: choose now.
        const ctx = context();
        holdTicks = now - lastEnd < RELAPSE_TICKS ? Math.min(MAX_HOLD_TICKS, holdTicks * 2) : HOLD_TICKS;
        holdUntil = now + holdTicks;
        if (ctx.foe !== null && !ctx.shouldLeave) {
          mode = 'fight';
          foeId = ctx.foe.id;
        } else {
          mode = 'walk';
          // with an enemy about: the way home; else the direction the bot wanted last
          const back =
            ctx.shouldLeave &&
            hypot2(prevDestX - ctx.home.x, prevDestZ - ctx.home.z) < hypot2(destX - ctx.home.x, destZ - ctx.home.z);
          goalX = back ? prevDestX : destX;
          goalZ = back ? prevDestZ : destZ;
        }
      }

      if (mode === 'fight') {
        const ctx = context();
        const foe = ctx.foe;
        if (foe === null || foe.id !== foeId || ctx.shouldLeave) {
          release(now);
          return cmds;
        }
        const out: Command[] = cmds.filter((c) => c.type !== 'move');
        if (self.cast !== null || out.some((c) => c.type === 'skill' || c.type === 'aimSkill')) return out;
        const d = hypot2(foe.x - self.x, foe.z - self.z);
        if (d > ctx.reach - 0.05) {
          const k = Math.max(0, d - ctx.reach + 0.4) / d;
          out.push({ actor: self.id, type: 'move', x: self.x + (foe.x - self.x) * k, z: self.z + (foe.z - self.z) * k });
        } else if (ctx.skillId !== null) {
          out.push({ actor: self.id, type: 'target', targetId: foe.id, autoAttack: false });
          out.push({ actor: self.id, type: 'skill', skillId: ctx.skillId });
        }
        return out;
      }

      // walk: only orders that lead roughly the chosen way
      const gx = goalX - self.x;
      const gz = goalZ - self.z;
      const gl = hypot2(gx, gz);
      if (gl < 0.8) {
        release(now);
        return cmds;
      }
      let moving = false;
      const out = cmds.filter((c) => {
        if (c.type !== 'move') return true;
        const dx = c.x - self.x;
        const dz = c.z - self.z;
        const ok = dx * gx + dz * gz > 0.2 * gl * hypot2(dx, dz);
        if (ok) moving = true;
        return ok;
      });
      const busy = self.cast !== null || out.some((c) => c.type === 'skill' || c.type === 'aimSkill' || c.type === 'recall');
      if (!moving && !busy && (self.state !== 'move' || out.length !== cmds.length)) {
        const same = self.moveTarget !== null && hypot2(self.moveTarget.x - goalX, self.moveTarget.z - goalZ) < 0.5;
        if (!same) out.push({ actor: self.id, type: 'move', x: goalX, z: goalZ });
      }
      return out;
    },
  };
}
