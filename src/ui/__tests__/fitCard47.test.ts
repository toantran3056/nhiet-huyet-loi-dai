import { describe, expect, it } from 'vitest';
import { pickFit } from '../fitCard';

describe('bảng thu vừa màn hình (47)', () => {
  it('bảng cao hơn màn hình được thu lại vừa cả chiều cao lẫn chiều rộng', () => {
    const r = pickFit(800, 400, 700, () => 600);
    expect(r.scale).toBeCloseTo(400 / 600);
    expect(600 * r.scale).toBeLessThanOrEqual(400.5);
    expect(r.width * r.scale).toBeLessThanOrEqual(800.5);
  });

  it('bảng rộng ra thì thấp đi (chữ bớt xuống dòng) nên được thu ít hơn', () => {
    const r = pickFit(800, 400, 800, (w) => 480000 / w);
    expect(r.scale).toBeGreaterThan(400 / 600);
    expect((480000 / r.width) * r.scale).toBeLessThanOrEqual(400.5);
  });

  it('không thu nhỏ quá mức đọc được', () => {
    expect(pickFit(800, 100, 700, () => 2000).scale).toBe(0.5);
  });
});
