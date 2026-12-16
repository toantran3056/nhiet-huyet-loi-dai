import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createArenaBackdrop, tamLoOuterHillHeight } from '../arena/backdrop';
import { createTamLoArena } from '../arena/tamLoArena';
import type { ArenaTextureSet } from '../materials';

function makeStubTextures(): ArenaTextureSet {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t as unknown as THREE.CanvasTexture;
  };
  const bundle = (key: ArenaTextureSet['stone']['key']) => ({
    key,
    map: tex(),
    normalMap: tex(),
    aoMap: tex(),
    emissiveMap: tex(),
  });
  return {
    stone: bundle('courtyard'),
    medallion: bundle('medallion'),
    roofTile: bundle('roofTile'),
    eaveTile: bundle('eaveTile'),
    plaster: bundle('plaster'),
    crimsonColumn: bundle('crimsonColumn'),
    crimsonLacquer: bundle('crimsonLacquer'),
    wood: bundle('wood'),
    window: bundle('window'),
    door: bundle('door'),
    awning: bundle('awning'),
    banner: bundle('banner'),
    carvedStone: bundle('stone'),
    bronze: bundle('bronze'),
    plaque: bundle('plaque'),
    lantern: bundle('lantern'),
    pine: bundle('pine'),
    snow: bundle('snow'),
    dispose: () => undefined,
  };
}

describe('19b Tam Lộ bright natural outer scenery', () => {
  it('replaces tiled dark ground and snowy pines with rolling meadow, instanced tree groves, and bright cloudy sky without touching interior fog', () => {
    const tex = makeStubTextures();
    const sunDir = new THREE.Vector3(36, 58, 38).normalize();
    const backdrop = createArenaBackdrop(sunDir, 'tamLo', tex);

    // No winter snow meshes or pavilions in Tam Lộ backdrop
    expect(backdrop.group.getObjectByName('outer-snow-terrain')).toBeUndefined();
    expect(backdrop.group.getObjectByName('outer-pines-snow')).toBeUndefined();
    expect(backdrop.group.getObjectByName('outer-pavilions-walls')).toBeUndefined();

    // Meadow terrain + instanced tree groves + bright sky dome exist
    const sky = backdrop.group.getObjectByName('sky-dome') as THREE.Mesh;
    const meadow = backdrop.group.getObjectByName('outer-meadow-terrain') as THREE.Mesh;
    const trunks = backdrop.group.getObjectByName('outer-meadow-trunks') as THREE.InstancedMesh;
    const pines = backdrop.group.getObjectByName('outer-meadow-pines') as THREE.InstancedMesh;
    const broadleaf = backdrop.group.getObjectByName('outer-meadow-broadleaf') as THREE.InstancedMesh;
    const shrubs = backdrop.group.getObjectByName('outer-meadow-shrubs') as THREE.InstancedMesh;

    expect(sky).toBeDefined();
    expect(meadow).toBeDefined();
    expect(trunks).toBeInstanceOf(THREE.InstancedMesh);
    expect(pines).toBeInstanceOf(THREE.InstancedMesh);
    expect(broadleaf).toBeInstanceOf(THREE.InstancedMesh);
    expect(shrubs).toBeInstanceOf(THREE.InstancedMesh);
    expect(trunks.count).toBeGreaterThan(200);
    expect(pines.count + broadleaf.count).toBe(trunks.count);
    expect(shrubs.count).toBeGreaterThan(100);

    // Meadow does NOT attach interior fog-of-war (only standard scene distance fog)
    const meadowMat = meadow.material as THREE.MeshToonMaterial;
    expect(meadowMat.userData._tamLoFogAttached).toBeUndefined();
    expect(meadowMat.fog).toBe(true);

    // Sky gradient uses bright blue -> pale horizon matching scene fog
    const skyMat = sky.material as THREE.ShaderMaterial;
    expect(skyMat.uniforms.uHorizon!.value.getHex()).toBe(0xdcf0ff);
    expect(skyMat.fragmentShader).toContain('skyNoise');

    // Outer hill height tucks slightly below y=0 inside map edge and gently rises outside
    expect(tamLoOuterHillHeight(78.5, 0)).toBeLessThan(-0.02);
    expect(tamLoOuterHillHeight(80, 0)).toBeCloseTo(-0.015, 3);
    expect(tamLoOuterHillHeight(140, 20)).toBeGreaterThan(1.5);
    expect(tamLoOuterHillHeight(140, 20)).toBeLessThan(18);

    // Interior tamLoArena remains untouched (all interior meshes keep _tamLoFogAttached)
    const arena = createTamLoArena(tex, sunDir);
    arena.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          expect(m.userData._tamLoFogAttached).toBe(true);
        }
      }
    });

    backdrop.update?.(1.5);
    arena.dispose();
    backdrop.dispose();
  });
});
