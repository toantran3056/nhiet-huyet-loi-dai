import { describe, expect, it } from 'vitest';
import { ALL_CHARS, runScenario, wastedFrac, type ScenarioId } from './tamLoAi30.harness';

// 30: full per-character x scenario audit table (wasted-skill ticks). Opt-in: AI30_AUDIT=1 npx vitest run <this file>.
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const RUN = ENV.AI30_AUDIT === '1';

describe.skipIf(!RUN)('30 audit: hard bot skill usage per character x scenario', () => {
  it('prints the table', () => {
    const scenarios: ScenarioId[] = ['a', 'a2', 'b', 'c', 'c2', 'd', 'e', 'f'];
    const lines: string[] = [];
    const reasons: Record<string, number> = {};
    for (const ch of ALL_CHARS) {
      const cells: string[] = [];
      for (const sc of scenarios) {
        const { usage: u } = runScenario(sc, ch, Number(ENV.AI30_SEED ?? 3001));
        const pct = (wastedFrac(u) * 100).toFixed(0);
        const casts = Object.entries(u.skillCasts).map(([k, v]) => `${k}${v}`).join(',');
        const idle = sc === 'c' || sc === 'c2' || sc === 'd' ? ` i${((u.idleReadyTicks / Math.max(1, u.aliveTicks)) * 100).toFixed(0)}%` : '';
        cells.push(`${sc}:${pct}% n${u.normalCasts} s[${casts}] f${u.firstSkillTick}${idle}`);
        for (const [k, v] of Object.entries(u.reasons)) reasons[`${ch}/${sc}/${k}`] = (reasons[`${ch}/${sc}/${k}`] ?? 0) + v;
      }
      lines.push(`AI30 ${ch.padEnd(11)} ${cells.join(' | ')}`);
    }
    console.log(lines.join('\n'));
    console.log(
      Object.entries(reasons)
        .sort((x, y) => y[1] - x[1])
        .map(([k, v]) => `AI30-REASON ${k} ${v}`)
        .join('\n'),
    );
    expect(lines.length).toBe(ALL_CHARS.length);
  }, 600000);
});
