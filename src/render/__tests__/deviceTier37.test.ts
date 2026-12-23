import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
let local = mem();
let session = mem();
let events = new Map<string, () => void>();

/** A fresh page load on a phone (coarse) or a computer; the storages survive between loads. */
const boot = async (coarse: boolean) => {
  events = new Map();
  const target = { addEventListener: (n: string, f: () => void) => void events.set(n, f), removeEventListener: (n: string) => void events.delete(n) };
  vi.stubGlobal('window', { ...target, location: { search: '' }, matchMedia: () => ({ matches: coarse }), localStorage: local, sessionStorage: session });
  vi.stubGlobal('document', { ...target, hidden: false });
  vi.resetModules();
  return import('../deviceTier');
};

describe('mức bộ nhớ theo thiết bị (37)', () => {
  beforeEach(() => {
    local = mem();
    session = mem();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('máy tính giữ nguyên texture gốc, điện thoại dùng texture nhỏ', async () => {
    const pc = await boot(false);
    expect(pc.getMemoryTier()).toBe('full');
    expect(pc.getMemoryLimits().model).toBe(Infinity);
    const phone = await boot(true);
    expect(phone.getMemoryTier()).toBe('mobile');
    expect(phone.getMemoryLimits().model).toBe(512);
  });

  it('trang bị trình duyệt đóng khi đang tải trận: lần sau chạy bản nhẹ nhất và nhớ luôn', async () => {
    (await boot(true)).markHeavyLoad();
    const next = await boot(true);
    expect(next.getMemoryTier()).toBe('minimal');
    expect(next.wasRecoveredFromCrash()).toBe(true);
    const later = await boot(true);
    expect(later.getMemoryTier()).toBe('minimal');
    expect(later.wasRecoveredFromCrash()).toBe(false);
  });

  it('48: mức hình mà "Tự động" phải hạ xuống được nhớ một ngày rồi quên', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000_000);
    const a = await boot(false);
    expect(a.getRememberedAutoPreset()).toBeNull();
    a.rememberAutoPreset('low');
    expect((await boot(false)).getRememberedAutoPreset()).toBe('low');
    now.mockReturnValue(1_000_000_000_000 + 25 * 3_600_000);
    expect((await boot(false)).getRememberedAutoPreset()).toBeNull();
    a.rememberAutoPreset('medium');
    a.rememberAutoPreset(null);
    expect(a.getRememberedAutoPreset()).toBeNull();
    now.mockRestore();
  });

  it('vào trận xong, hoặc tự tải lại trang: không bị coi là hết bộ nhớ', async () => {
    (await boot(true)).markHeavyLoad()();
    expect((await boot(true)).getMemoryTier()).toBe('mobile');
    (await boot(true)).markHeavyLoad();
    events.get('pagehide')!();
    expect((await boot(true)).getMemoryTier()).toBe('mobile');
  });
});
