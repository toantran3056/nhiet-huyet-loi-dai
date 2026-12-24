import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createAdaptiveQuality } from '../adaptiveQuality';
import { getQualityPixelRatio } from '../post';
import { createSunShadows, markLiveShadow, markStillShadow, refreshStillShadows } from '../shadows';

const setup = () => {
  const scene = new THREE.Scene();
  const shadows = createSunShadows(scene, 0xffffff, 1);
  shadows.setSizes({ still: 1024, live: 512 });
  shadows.setArena(new THREE.Vector3(36, 58, 38), { left: -84, right: 84, top: 84, bottom: -84, far: 180 }, 24);
  const mesh = (): THREE.Mesh => {
    const m = new THREE.Mesh();
    m.castShadow = true;
    return m;
  };
  const arena = new THREE.Group();
  markStillShadow(arena);
  const wall = mesh();
  const gate = new THREE.Group();
  markLiveShadow(gate);
  const leaf = mesh();
  gate.add(leaf);
  arena.add(wall, gate);
  const hero = mesh();
  scene.add(arena, hero);
  const lights = scene.children.filter((c): c is THREE.DirectionalLight => c instanceof THREE.DirectionalLight);
  /** One frame; tells which of the two maps is drawn, as the renderer would. */
  const frame = (): { still: boolean; live: boolean; wallCasts: boolean } => {
    shadows.update(scene, new THREE.Vector3(5, 0, 5), true);
    const [sun, live] = lights as [THREE.DirectionalLight, THREE.DirectionalLight];
    const r = { still: sun.shadow.needsUpdate, live: live.shadow.needsUpdate, wallCasts: wall.castShadow };
    sun.shadow.needsUpdate = false;
    live.shadow.needsUpdate = false;
    return r;
  };
  return { frame, leaf, hero };
};

describe('bóng vẽ sẵn, độ phân giải (49)', () => {
  it('bóng cảnh chỉ vẽ một lần, vẽ lại đủ mỗi khi cảnh đổi; bóng nhân vật và cổng vẽ mỗi lượt', () => {
    const { frame, leaf, hero } = setup();
    const first = frame();
    expect([first.still, first.wallCasts]).toEqual([true, true]);
    for (let i = 0; i < 3; i += 1) expect(frame()).toEqual({ still: false, live: true, wallCasts: false });
    for (let i = 0; i < 2; i += 1) {
      refreshStillShadows();
      const again = frame();
      expect([again.still, again.wallCasts]).toEqual([true, true]);
      expect(frame()).toEqual({ still: false, live: true, wallCasts: false });
    }
    expect([leaf.castShadow, hero.castShadow]).toEqual([true, true]);
  });

  it('tablet 2560x1600: mức Cao vẽ đủ từng điểm ảnh, Trung bình 2048x1280; không mức nào thấp hơn trước', () => {
    expect(getQualityPixelRatio('high', 2, 1280 * 800)).toBe(2);
    expect(getQualityPixelRatio('medium', 2, 1280 * 800)).toBeCloseTo(1.6, 1);
    expect(getQualityPixelRatio('medium', 3, 932 * 430)).toBe(2);
    expect(getQualityPixelRatio('high', 1, 1920 * 1080)).toBe(1);
    expect(getQualityPixelRatio('high', 1.5, 2560 * 1440)).toBe(1.5);
    expect(getQualityPixelRatio('medium', 2, 2560 * 1440)).toBe(1.25);
  });

  it('Tự động: 45 hình/giây chỉ bớt độ nét một chút, không hạ mức', () => {
    const a = createAdaptiveQuality('auto', 'medium');
    for (let i = 0; i < 45 * 60; i += 1) a.step(1 / 45);
    expect(a.preset).toBe('medium');
    expect(a.scale).toBeCloseTo(0.8);
  });
});
