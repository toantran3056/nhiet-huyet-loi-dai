import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { pickLodLevel } from '../character/lod';
import { skipWhenHidden, updateSceneMatrices } from '../matrixUpdate';

describe('48: lighter drawing, same picture', () => {
  it('detail levels by distance: no farthest level without d3, no flicker at a border', () => {
    const t = { d1: 5, d2: 12, d3: 20 };
    const walk = (ds: number[], th: { d1: number; d2: number; d3?: number }): number[] => {
      let l = 0;
      return ds.map((d) => (l = pickLodLevel(d, l, th, 4)));
    };
    expect(walk([4, 6, 13, 21, 19, 17.9, 10, 4], t)).toEqual([0, 1, 2, 3, 3, 2, 1, 0]);
    expect(walk([4, 6, 13, 500], { d1: 5, d2: 12 })).toEqual([0, 1, 2, 2]);
    expect(pickLodLevel(3, 3, t, 4)).toBeLessThan(3);
  });

  it('a hidden model costs no matrices and stands at its new place in the first frame it is shown', () => {
    const scene = new THREE.Scene();
    const hero = new THREE.Group();
    const bone = new THREE.Object3D();
    bone.position.y = 1;
    hero.add(bone);
    scene.add(hero);
    skipWhenHidden(hero);
    updateSceneMatrices(scene);
    hero.visible = false;
    hero.position.x = 7;
    updateSceneMatrices(scene);
    expect(bone.matrixWorld.elements[12]).toBe(0);
    hero.visible = true;
    updateSceneMatrices(scene);
    expect(bone.matrixWorld.elements[12]).toBe(7);
    expect(bone.matrixWorld.elements[13]).toBe(1);
  });
});
