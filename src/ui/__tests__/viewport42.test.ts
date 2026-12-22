import { describe, expect, it } from 'vitest';
import { touchOverlayScale, touchPopupFactor } from '../../render/vfx/combatOverlay';
import { cornerInset } from '../TouchControls';
import { boxDiffers } from '../viewportGuard';

describe('42 phone screen fit', () => {
  it('notices a picture that is shifted or has an old size, ignores rounding', () => {
    const screen = { left: 0, top: 0, width: 932, height: 430 };
    expect(boxDiffers({ left: 0, top: 0.4, width: 932, height: 429.6 }, screen)).toBe(false);
    expect(boxDiffers({ ...screen, left: 59 }, screen)).toBe(true);
    expect(boxDiffers({ ...screen, width: 430, height: 932 }, screen)).toBe(true);
  });

  it('minimap corner: plain screen, wide notch, camera island', () => {
    expect(cornerInset(0)).toBeNull();
    expect(cornerInset(47)!.left).toBeGreaterThanOrEqual(33);
    expect(cornerInset(59)!.left).toBe(16);
  });

  it('tags and flying texts are small on phones and grow with the screen', () => {
    const phone = touchOverlayScale(932, 430);
    const tablet = touchOverlayScale(1180, 820);
    expect(34 * touchPopupFactor(34, 932, 430)).toBe(14);
    expect(12 * touchPopupFactor(12, 932, 430)).toBeCloseTo(9.5);
    expect(touchPopupFactor(8, 932, 430)).toBe(1);
    expect(tablet.tag).toBeGreaterThan(phone.tag);
    expect(tablet.tag).toBeLessThan(1);
  });
});
