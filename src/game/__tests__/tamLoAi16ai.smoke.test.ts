import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { nearestPointOnLane } from '../../sim/tamLo/tamLo';
import { createTamLoWorld, step } from '../../sim';
import type { AiDifficulty } from '../flow';

// 16ai smoke only: lanes reached / not stuck / no NaN. Never asserts who wins or how long a match lasts.
describe('16ai Tam Lộ AI smoke (3 sim minutes, 10 bots)', () => {
  it('bots reach their lanes, never freeze, no NaN', () => {
    const world = createTamLoWorld({ seed: 7 });
    const diffs: AiDifficulty[] = ['easy', 'normal', 'hard', 'hard', 'normal'];
    const ctrls = world.fighters.map((f, i) => createAiController(diffs[i % 5]!, 7 + f.id * 977, f.id));
    const total = 3 * 60 * world.config.tickRate;
    const tr = world.config.tickRate;
    const lastActive = new Map<number, number>();
    const lastPos = new Map<number, { x: number; z: number }>();
    let worstIdle = 0;
    const reachedLane = new Set<number>();
    const times: number[] = [];
    for (let t = 0; t < total; t += 1) {
      const t0 = performance.now();
      const cmds = ctrls.flatMap((c) => c.nextCommands(world));
      times.push(performance.now() - t0);
      const events = step(world, cmds);
      for (const c of ctrls) c.observeEvents?.(events);
      if (world.phase !== 'fighting') continue;
      for (const f of world.fighters) {
        expect(Number.isFinite(f.x) && Number.isFinite(f.z) && Number.isFinite(f.hp)).toBe(true);
        if (f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) {
          lastActive.set(f.id, world.tick);
          continue;
        }
        const p = lastPos.get(f.id);
        const moved = !p || Math.hypot(p.x - f.x, p.z - f.z) > 0.02;
        const acting = f.state !== 'idle' || f.cast !== null;
        if (moved || acting || f.recallTicks > 0) lastActive.set(f.id, world.tick);
        lastPos.set(f.id, { x: f.x, z: f.z });
        const idle = (world.tick - (lastActive.get(f.id) ?? world.tick)) / tr;
        if (idle > worstIdle) worstIdle = idle;
        if (world.tick < 60 * tr + 200) {
          const d = Math.min(
            nearestPointOnLane(f.x, f.z, 'top').dist,
            nearestPointOnLane(f.x, f.z, 'mid').dist,
            nearestPointOnLane(f.x, f.z, 'bot').dist,
          );
          if (d < 12) reachedLane.add(f.id);
        }
      }
    }
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(`AI-TIME avg=${avg.toFixed(3)}ms max=${Math.max(...times).toFixed(3)}ms worstIdle=${worstIdle.toFixed(2)}s lane=${reachedLane.size}`);
    expect(reachedLane.size).toBe(world.fighters.length);
    // 16aj: minion HP x3 -> longer lane clashes where bots legitimately hold position behind the frontline.
    expect(worstIdle).toBeLessThanOrEqual(10);
  }, 120000);
});
