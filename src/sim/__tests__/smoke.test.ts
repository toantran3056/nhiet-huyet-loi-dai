import { describe, expect, it } from 'vitest';
import { setLocale, t } from '../../i18n';
import { SIM_TICK_RATE } from '../index';

describe('i18n smoke tests', () => {
  it('returns localized Vietnamese string for known keys', () => {
    setLocale('vi');
    expect(t('app.title')).toBe('Nhiệt Huyết Lôi Đài');
    expect(t('debug.fps', { fps: 60 })).toBe('FPS: 60');
  });

  it('returns the key itself without throwing when key is missing', () => {
    expect(() => t('missing.key.example')).not.toThrow();
    expect(t('missing.key.example')).toBe('missing.key.example');
  });

  it('keeps sim fixed tick rate at 60Hz', () => {
    expect(SIM_TICK_RATE).toBe(60);
  });
});
