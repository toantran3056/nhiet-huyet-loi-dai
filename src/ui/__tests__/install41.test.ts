import { describe, expect, it } from 'vitest';
import { createBuildQueue } from '../../render/buildQueue';
import { installWay } from '../installApp';

describe('41 install to device', () => {
  it('picks the way for each device, nothing once installed', () => {
    const base = { standalone: false, hasPrompt: false, ios: false, touch: false };
    expect(installWay(base)).toBeNull();
    expect(installWay({ ...base, hasPrompt: true })).toBe('prompt');
    expect(installWay({ ...base, ios: true, touch: true })).toBe('ios');
    expect(installWay({ ...base, touch: true })).toBe('menu');
    expect(installWay({ standalone: true, hasPrompt: true, ios: true, touch: true })).toBeNull();
  });
});

describe('41 build queue', () => {
  it('runs one job at a time, in order, and goes on after a failed one', async () => {
    const q = createBuildQueue();
    const log: string[] = [];
    const job = (n: string, fail = false) => async () => {
      log.push(`${n}+`);
      await Promise.resolve();
      log.push(`${n}-`);
      if (fail) throw new Error(n);
    };
    const failed = q.add(job('a', true)).catch(() => 'failed');
    q.spread = true;
    await Promise.all([failed, q.add(job('b')), q.add(job('c'))]);
    expect(await failed).toBe('failed');
    expect(log).toEqual(['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
  });
});
