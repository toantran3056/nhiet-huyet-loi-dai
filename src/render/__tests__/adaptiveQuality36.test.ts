import { describe, expect, it } from 'vitest';
import { createAdaptiveQuality, type AdaptiveQuality } from '../adaptiveQuality';
import { SETTINGS_STORAGE_KEY, createSettingsStore } from '../../game/settings';

const run = (a: AdaptiveQuality, fps: number, sec: number): void => {
  for (let i = 0; i < fps * sec; i += 1) a.step(1 / fps);
};
const storageWith = (json?: string) => {
  const m = new Map<string, string>(json ? [[SETTINGS_STORAGE_KEY, json]] : []);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('chất lượng đồ họa 4 mục (36)', () => {
  it('Thấp / Trung bình / Cao đứng yên dù máy rất chậm', () => {
    for (const q of ['low', 'medium', 'high'] as const) {
      const a = createAdaptiveQuality(q);
      run(a, 15, 60);
      expect([a.preset, a.scale]).toEqual([q, 1]);
    }
  });

  it('Tự động: máy khỏe giữ mức Cao đầy đủ', () => {
    const a = createAdaptiveQuality('auto');
    run(a, 60, 60);
    expect([a.preset, a.scale]).toEqual(['high', 1]);
  });

  it('Tự động: cửa sổ bị che (1 hình/giây) không bị coi là máy yếu', () => {
    const a = createAdaptiveQuality('auto');
    run(a, 1, 120);
    expect([a.preset, a.scale]).toEqual(['high', 1]);
  });

  it('Tự động: giảm độ phân giải trước, vẫn chậm mới hạ xuống Trung bình rồi Thấp', () => {
    const a = createAdaptiveQuality('auto');
    run(a, 30, 6);
    expect(a.preset).toBe('high');
    expect(a.scale).toBeLessThan(1);
    run(a, 30, 60);
    expect(a.preset).toBe('low');
    expect(a.scale).toBeCloseTo(0.7);
  });

  it('Tự động (47): máy rất chậm (10 hình/giây) xuống mức nhẹ nhất trong vài giây; khựng ngắn lúc tải thì không', () => {
    const a = createAdaptiveQuality('auto', 'medium');
    run(a, 10, 3);
    expect([a.preset, a.scale]).toEqual(['medium', 0.7]);
    run(a, 10, 5);
    expect(a.preset).toBe('low');
    const b = createAdaptiveQuality('auto', 'medium');
    run(b, 2.5, 2);
    run(b, 60, 5);
    expect(b.preset).toBe('medium');
    expect(b.scale).toBeGreaterThanOrEqual(0.9);
  });

  it('Tự động: máy mượt lại thì độ phân giải tăng lại; chọn mức cố định thì về đúng mức đó', () => {
    const a = createAdaptiveQuality('auto');
    run(a, 30, 6);
    run(a, 60, 60);
    expect([a.preset, a.scale]).toEqual(['high', 1]);
    run(a, 30, 6);
    a.reset('medium');
    expect([a.preset, a.scale]).toEqual(['medium', 1]);
  });

  it('người mới mặc định Tự động; "high" cũ thành Tự động, mức tự chọn và "Cao" chọn mới được giữ', () => {
    expect(createSettingsStore(storageWith()).get().quality).toBe('auto');
    expect(createSettingsStore(storageWith('{"quality":"high","sfxVolume":0.5}')).get()).toMatchObject({ quality: 'auto', sfxVolume: 0.5 });
    expect(createSettingsStore(storageWith('{"quality":"low"}')).get().quality).toBe('low');
    const st = storageWith();
    createSettingsStore(st).update({ quality: 'high' });
    expect(createSettingsStore(st).get().quality).toBe('high');
  });
});
