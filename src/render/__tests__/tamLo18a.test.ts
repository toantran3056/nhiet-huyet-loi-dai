import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyTeamColor } from '../character/teamColors';
import { cloneMaterialForMinionFade } from '../arena/tamLoEntities';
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

describe('18a Tam Lộ render fixes (crimson minion death clone, toon bushes, synced stairs/walls)', () => {
  it('preserves applyTeamColor shader hooks when cloning crimson minion materials for death fade', () => {
    for (const charId of ['minionMelee', 'minionRanged'] as const) {
      const base = new THREE.MeshStandardMaterial({ color: 0xffffff });
      const applied = applyTeamColor(base, charId, 'crimson');
      expect(applied).toBe(true);
      const expectedKey = `hkgh-team-${charId}-crimson-v1`;
      expect(base.customProgramCacheKey()).toBe(expectedKey);

      // Plain Material.clone() drops onBeforeCompile and customProgramCacheKey,
      // while cloneMaterialForMinionFade preserves both so crimson capes stay red.
      const faded = cloneMaterialForMinionFade(base, 0.65);
      expect(faded.transparent).toBe(true);
      expect(faded.opacity).toBeCloseTo(0.65, 6);
      expect(faded.onBeforeCompile).toBe(base.onBeforeCompile);
      expect(faded.customProgramCacheKey()).toBe(expectedKey);

      base.dispose();
      faded.dispose();
    }
  });

  it('uses MeshToonMaterial for bush/bamboo foliage and keeps fog/occlusion hooks attached', () => {
    const tex = makeStubTextures();
    const arena = createTamLoArena(tex, new THREE.Vector3(0.4, 0.85, 0.3));
    const bushSolid = arena.group.getObjectByName('tam-lo-bushes-solid') as THREE.InstancedMesh;
    const bushFaded = arena.group.getObjectByName('tam-lo-bushes-faded') as THREE.InstancedMesh;
    const bambooSolid = arena.group.getObjectByName('tam-lo-bamboo-solid') as THREE.InstancedMesh;
    const bambooFaded = arena.group.getObjectByName('tam-lo-bamboo-faded') as THREE.InstancedMesh;

    for (const mesh of [bushSolid, bushFaded, bambooSolid, bambooFaded]) {
      const mat = mesh.material as THREE.MeshToonMaterial;
      expect(mat).toBeInstanceOf(THREE.MeshToonMaterial);
      expect(mat.userData._tamLoFogAttached).toBe(true);
    }
    expect((bushSolid.material as THREE.Material).userData._tamLoOcclusionAttached).toBe(true);
    expect((bambooSolid.material as THREE.Material).userData._tamLoOcclusionAttached).toBe(true);

    arena.dispose();
  });
});
