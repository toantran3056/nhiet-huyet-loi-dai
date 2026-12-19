import { describe, it } from 'vitest';
import { buildScenario31, runScenario31, longestHitRun, TPS, type Scenario31, type Boss31, type Opts31 } from './tamLoAi31.harness';

// AI31_TRACE=1 npx vitest run src/game/__tests__/tamLoAi31.diag.test.ts --silent=false
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const RUN = ENV.AI31_TRACE === '1';

describe.skipIf(!RUN)('31 diag', () => {
  const cases: [Scenario31, Boss31, Opts31][] = [
    ['a', 'H', {}],
    ['a', 'G', {}],
    ['b', 'H', {}],
    ['c', 'G', {}],
    ['d', 'H', {}],
    ['e', 'H', {}],
    ['b', 'H', { gold: 3000 }],
    ['c', 'G', { gold: 3000 }],
    ['b', 'H', { botHp: 0.6 }],
    ['a', 'H', { humanStays: true }],
    ['b', 'H', { redDead: 3 }],
    ['b', 'H', { outerTowerPoke: true }],
    ['b', 'H', { gold: 8000 }],
  ];
  for (const [id, boss, opts] of cases) {
    it(`${id} ${boss} ${JSON.stringify(opts)}`, () => {
      const sw = buildScenario31(id, 3101, boss, opts);
      const r = runScenario31(sw, 3101, true);
      const lines: string[] = [`== ${id} ${boss}: bossDead=${(r.bossDeadTick / TPS).toFixed(2)} humanArrive=${(r.humanArriveTick / TPS).toFixed(2)} humanHit=${(r.humanFirstHit / TPS).toFixed(2)}`];
      for (const tr of r.traces.values()) {
        lines.push(
          `bot ${tr.id} firstHit=${(tr.firstBossHit / TPS).toFixed(2)} hits=${tr.bossHitTicks.length} run=${(longestHitRun(tr.bossHitTicks, 2 * TPS) / TPS).toFixed(1)}s left=${(tr.leftTick / TPS).toFixed(2)} defend=${(tr.defendTick / TPS).toFixed(2)} assigned=${(tr.defendAssignedTick / TPS).toFixed(2)} gaveUp=${(tr.gaveUpTick / TPS).toFixed(2)}`,
        );
        if (sw.bossBots.includes(tr.id) || id === 'e') for (const l of tr.log) lines.push('   ' + l);
      }
      console.log(lines.join('\n'));
    }, 120000);
  }
});
