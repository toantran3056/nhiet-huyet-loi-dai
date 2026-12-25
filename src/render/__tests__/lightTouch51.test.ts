import { describe, expect, it } from 'vitest';
import { createAdaptiveQuality } from '../adaptiveQuality';

const run = (a: ReturnType<typeof createAdaptiveQuality>, fps: number, sec: number): void => {
  for (let i = 0; i < fps * sec; i += 1) a.step(1 / fps);
};

describe('máy cảm ứng: mức tự chọn giữ hiệu ứng, độ nét theo sức máy (51)', () => {
  it('máy chậm bớt độ nét tới sàn nhưng không bao giờ đổi mức; mượt lại thì nét lại', () => {
    const a = createAdaptiveQuality('high', 'medium', true);
    run(a, 30, 60);
    expect(a.preset).toBe('high');
    expect(a.scale).toBeCloseTo(0.7);
    run(a, 90, 120);
    expect([a.preset, a.scale]).toEqual(['high', 1]);
  });

  it('máy đủ mượt thì giữ nguyên độ nét', () => {
    const a = createAdaptiveQuality('high', 'medium', true);
    run(a, 60, 60);
    expect(a.scale).toBe(1);
  });
});
