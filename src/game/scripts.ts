import { SIM_TICK_RATE } from '../sim/config';
import type { Command, World } from '../sim/types';

export type DebugScriptMode = 'kep' | 'chay';

export const SCRIPT_DURATION_TICKS = 20 * SIM_TICK_RATE; // 1200 ticks = 20s

export interface ScriptRunner {
  readonly mode: DebugScriptMode;
  readonly elapsedTicks: number;
  readonly done: boolean;
  nextCommands(world: World, actorId: number): Command[];
}

/**
 * Automated 20-second combat script driver for `?script=kep` and `?script=chay`:
 * - `kep`: kẹp at cast tick 25 (inside 8-tick window [22..29]) x4, then let 5th cast commit to release, repeat.
 * - `chay`: cast F1 continuously without kẹp.
 */
export function createScriptRunner(mode: DebugScriptMode): ScriptRunner {
  let elapsedTicks = 0;
  let started = false;
  let postCancelMoveTicks = 0;
  let stepToggle = 1;

  return {
    get mode(): DebugScriptMode {
      return mode;
    },
    get elapsedTicks(): number {
      return elapsedTicks;
    },
    get done(): boolean {
      return elapsedTicks >= SCRIPT_DURATION_TICKS;
    },
    nextCommands(world: World, actorId: number): Command[] {
      if (elapsedTicks >= SCRIPT_DURATION_TICKS) {
        return [];
      }
      elapsedTicks += 1;

      if (world.phase !== 'fighting') {
        started = false;
        postCancelMoveTicks = 0;
        return [];
      }

      const player = world.fighters.find((f) => f.id === actorId);
      const opponent = world.fighters.find((f) => f.id !== actorId);
      if (!player || !opponent || player.state === 'dead' || opponent.state === 'dead') {
        return [];
      }

      const cmds: Command[] = [];

      if (!started) {
        started = true;
        cmds.push({ actor: actorId, type: 'target', targetId: opponent.id });
        cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
        return cmds;
      }

      if (player.mp <= 40 && player.mpPotionCd === 0 && player.mpPotions > 0) {
        cmds.push({ actor: actorId, type: 'potion', kind: 'mp' });
      }

      if (mode === 'chay') {
        // Spam F1 continuously without kẹp: queue right before finish or cast when idle
        if (player.cast !== null && player.queuedSkillId === null && player.cast.tick >= 120) {
          cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
        } else if (
          player.cast === null &&
          player.queuedSkillId === null &&
          player.state !== 'chase'
        ) {
          cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
        }
        return cmds;
      }

      // Mode 'kep': kẹp x4 at cast tick 25 (issued when pre-step cast.tick === 24), then let 5th cast release
      const bankCount = player.kepBank?.targetId === opponent.id ? player.kepBank.count : 0;

      if (player.cast !== null && player.cast.skillId === 'phongLoi') {
        if (bankCount < 4 && !player.cast.committed && player.cast.tick === 24) {
          const dx = opponent.x - player.x;
          const dz = opponent.z - player.z;
          const dist = Math.hypot(dx, dz);
          let moveX: number;
          let moveZ: number;
          if (dist > 1.8) {
            const ux = dx / dist;
            const uz = dz / dist;
            moveX = opponent.x - ux * 1.4;
            moveZ = opponent.z - uz * 1.4;
          } else {
            // Small step within phongLoi 3m range so animation cleanly cuts to run without leaving range
            stepToggle = -stepToggle;
            moveX = opponent.x - 1.2;
            moveZ = opponent.z + stepToggle * 0.65;
          }
          cmds.push({ actor: actorId, type: 'move', x: moveX, z: moveZ });
          postCancelMoveTicks = 6;
          return cmds;
        }
        if (bankCount >= 4 && player.queuedSkillId === null && player.cast.tick >= 120) {
          cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
        }
        return cmds;
      }

      if (postCancelMoveTicks > 0) {
        postCancelMoveTicks -= 1;
        if (postCancelMoveTicks === 0 && player.queuedSkillId === null) {
          cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
        }
        return cmds;
      }

      if (player.cast === null && player.queuedSkillId === null && player.state !== 'chase') {
        cmds.push({ actor: actorId, type: 'skill', skillId: 'phongLoi' });
      }

      return cmds;
    },
  };
}
