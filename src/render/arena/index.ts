import * as THREE from 'three';
import { createArenaTextures } from '../materials';
import { createCourtyard } from './courtyard';
import { createPerimeterWalls } from './walls';
import { createArenaBuildings } from './buildings';
import { createArenaProps } from './props';
import { createArenaBackdrop } from './backdrop';
import { createFallingSnow } from './snow';

export interface SnowCitadelArenaHandle {
  group: THREE.Group;
  update(elapsedSeconds: number, cameraFocus: THREE.Vector3): void;
  dispose(): void;
}

/**
 * Builds the entire procedural "Quảng Trường Tuyết Thành" (Snow Citadel Square) arena.
 */
export function createSnowCitadelArena(
  sunDirection: THREE.Vector3
): SnowCitadelArenaHandle {
  const group = new THREE.Group();
  group.name = 'snow-citadel-arena';

  const textures = createArenaTextures();
  const courtyard = createCourtyard(textures);
  const walls = createPerimeterWalls(textures);
  const buildings = createArenaBuildings(textures);
  const props = createArenaProps(textures);
  const backdrop = createArenaBackdrop(sunDirection);
  const snow = createFallingSnow();

  group.add(
    backdrop.group,
    courtyard.group,
    walls.group,
    buildings.group,
    props.group,
    snow.points
  );

  // The arena never moves (only shader time uniforms and the falling-snow points animate): bake local matrices once.
  for (const g of [backdrop.group, courtyard.group, walls.group, buildings.group, props.group]) {
    g.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  return {
    group,
    update(elapsedSeconds: number, cameraFocus: THREE.Vector3): void {
      props.update(elapsedSeconds);
      snow.update(elapsedSeconds, cameraFocus);
    },
    dispose(): void {
      snow.dispose();
      backdrop.dispose();
      props.dispose();
      buildings.dispose();
      walls.dispose();
      courtyard.dispose();
      textures.dispose();
    },
  };
}
