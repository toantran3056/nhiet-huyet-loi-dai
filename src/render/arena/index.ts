import { markStillShadow } from '../shadows';
import * as THREE from 'three';
import type { SimMatchMode } from '../../sim/types';
import { createArenaTextures, type ArenaTextureSet } from '../materials';
import { createCourtyard } from './courtyard';
import { createPerimeterWalls } from './walls';
import { createArenaBuildings } from './buildings';
import { createArenaProps } from './props';
import { createArenaBackdrop } from './backdrop';
import { createFallingSnow } from './snow';
import { createTheLucChienArena } from './theLucChienArena';
import { createTamLoArena } from './tamLoArena';

export interface SnowCitadelArenaHandle {
  group: THREE.Group;
  readonly mode: SimMatchMode;
  setGatesOpen(open: boolean, instant?: boolean): void;
  setGateElapsed(realSecondsSinceOpen: number | null): void;
  update(elapsedSeconds: number, cameraFocus: THREE.Vector3, deltaSeconds?: number): void;
  dispose(disposeTextures?: boolean): void;
}

/**
 * Builds the procedural "Quảng Trường Tuyết Thành" (Snow Citadel Square) arena
 * in either `'loiDai'` or `'theLucChien'` mode.
 */
export function createSnowCitadelArena(
  sunDirection: THREE.Vector3,
  mode: SimMatchMode = 'loiDai',
  sharedTextures?: ArenaTextureSet
): SnowCitadelArenaHandle {
  const group = new THREE.Group();
  markStillShadow(group);
  const ownsTextures = !sharedTextures;
  const textures = sharedTextures ?? createArenaTextures();
  const backdrop = createArenaBackdrop(sunDirection, mode, textures);
  const snow = createFallingSnow();

  if (mode === 'tamLo') {
    group.name = 'tam-lo-arena-root';
    const tamLo = createTamLoArena(textures, sunDirection);
    group.add(backdrop.group, tamLo.group);
    backdrop.group.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
    snow.dispose();
    return {
      group,
      mode,
      setGatesOpen(): void {},
      setGateElapsed(): void {},
      update(elapsedSeconds: number): void {
        tamLo.update(elapsedSeconds);
        backdrop.update?.(elapsedSeconds);
      },
      dispose(disposeTextures = ownsTextures): void {
        backdrop.dispose();
        tamLo.dispose();
        if (disposeTextures) textures.dispose();
      },
    };
  }

  if (mode === 'theLucChien') {
    group.name = 'snow-citadel-arena-tlc';
    const tlc = createTheLucChienArena(textures, sunDirection);
    group.add(backdrop.group, tlc.group, snow.points);

    backdrop.group.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });

    return {
      group,
      mode,
      setGatesOpen(open: boolean, instant = false): void {
        tlc.setGatesOpen(open, instant);
      },
      setGateElapsed(realSecondsSinceOpen: number | null): void {
        tlc.setGateElapsed(realSecondsSinceOpen);
      },
      update(elapsedSeconds: number, cameraFocus: THREE.Vector3, deltaSeconds = 0): void {
        tlc.update(elapsedSeconds, deltaSeconds);
        snow.update(elapsedSeconds, cameraFocus);
      },
      dispose(disposeTextures = ownsTextures): void {
        snow.dispose();
        backdrop.dispose();
        tlc.dispose();
        if (disposeTextures) {
          textures.dispose();
        }
      },
    };
  }

  group.name = 'snow-citadel-arena';
  const courtyard = createCourtyard(textures);
  const walls = createPerimeterWalls(textures);
  const buildings = createArenaBuildings(textures);
  const props = createArenaProps(textures);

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
    mode,
    setGatesOpen(): void {
      // No-op in Lôi Đài
    },
    setGateElapsed(): void {
      // No-op in Lôi Đài
    },
    update(elapsedSeconds: number, cameraFocus: THREE.Vector3): void {
      props.update(elapsedSeconds);
      snow.update(elapsedSeconds, cameraFocus);
    },
    dispose(disposeTextures = ownsTextures): void {
      snow.dispose();
      backdrop.dispose();
      props.dispose();
      buildings.dispose();
      walls.dispose();
      courtyard.dispose();
      if (disposeTextures) {
        textures.dispose();
      }
    },
  };
}
