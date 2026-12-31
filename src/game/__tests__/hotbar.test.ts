import { describe, expect, it } from 'vitest';
import {
  HOTBAR_STORAGE_KEY,
  HP_POTION_ACTION,
  actionForSlot,
  createHotbarStore,
  defaultLayout,
  slotForKey,
  swapSlots,
} from '../hotbar';

function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('hotbar layout', () => {
  it('defaults: skills in F1.., potion in 1, rest empty', () => {
    const l = defaultLayout('ninja');
    expect(l.f1).toBe('nhatKich');
    expect(l.f2).toBe('baoDoc');
    expect(l.f3).toBe('luotNinja');
    expect(l.f4).toBe('tangHinh');
    expect(l.f5).toBe('kinhCong');
    expect(l.d1).toBe(HP_POTION_ACTION);
    expect(l.d2).toBeNull();
  });

  it('swaps and moves into empty slots', () => {
    const l = defaultLayout('ninja');
    const s = swapSlots(l, 'f1', 'f2');
    expect(s.f1).toBe('baoDoc');
    expect(s.f2).toBe('nhatKich');
    const m = swapSlots(l, 'f1', 'd5');
    expect(m.f1).toBeNull();
    expect(m.d5).toBe('nhatKich');
    expect(l.f1).toBe('nhatKich');
  });

  it('persists per character and resets', () => {
    const st = memStorage();
    const a = createHotbarStore(st);
    a.set('ninja', swapSlots(a.get('ninja'), 'f1', 'd5'));
    expect(st.getItem(HOTBAR_STORAGE_KEY)).toContain('ninja');
    const b = createHotbarStore(st);
    expect(b.get('ninja').d5).toBe('nhatKich');
    expect(b.get('quyenSu').f1).toBe('luot');
    expect(b.reset('ninja').f1).toBe('nhatKich');
    expect(createHotbarStore(st).get('ninja').f1).toBe('nhatKich');
  });

  it('tolerates corrupt storage', () => {
    const st = memStorage();
    st.setItem(HOTBAR_STORAGE_KEY, '{bad');
    expect(createHotbarStore(st).get('ninja').f1).toBe('nhatKich');
  });

  it('maps keys to slots and actions', () => {
    expect(slotForKey({ key: 'F10' })).toBe('f10');
    expect(slotForKey({ key: 'F3' })).toBe('f3');
    expect(slotForKey({ key: '1', code: 'Digit1' })).toBe('d1');
    expect(slotForKey({ key: '0', code: 'Numpad0' })).toBe('d0');
    expect(slotForKey({ key: 'a', code: 'KeyA' })).toBeNull();
    const l = defaultLayout('quyenSu');
    expect(actionForSlot(l, slotForKey({ key: 'F2' })!)).toBe('quyenLien');
    expect(actionForSlot(l, slotForKey({ key: '1', code: 'Digit1' })!)).toBe(HP_POTION_ACTION);
  });
});
