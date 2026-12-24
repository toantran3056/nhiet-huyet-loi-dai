import { markLiveShadow } from '../shadows';
import * as THREE from 'three';
import {
  TLC_GATE_HALF_WIDTH,
  TLC_LEFT_WAIT_RECT,
  TLC_MAIN_RECT,
  TLC_RALLY_X,
  TLC_RIGHT_WAIT_RECT,
  TLC_WALL_HALF_THICKNESS,
} from '../../sim/config';
import { PALETTE } from '../palette';
import {
  type ArenaTextureSet,
  type SurfaceToonShaderUniforms,
  createOutlineMesh,
  createSurfaceMaterial,
  patchSurfaceToonShader,
} from '../materials';
import {
  applyBoxSideUVs,
  applyVertexAO,
  createBeveledBoxGeometry,
  createColumnPlinthGeometry,
  createCurvedHipRoofParts,
  createDougongClusterGeometry,
  createEaveTileCapGeometry,
  mergeNormalized,
  sampleHipRoofEaveMedallionMatrices,
  transformGeometry,
} from './geometryUtils';
import { createWallGableRoofParts } from './walls';

export interface TheLucChienArenaHandle {
  readonly group: THREE.Group;
  setGatesOpen(open: boolean, instant?: boolean): void;
  /**
   * 16j: drive the gate visuals from match time instead of events: `null` = closed (waiting phase),
   * otherwise real seconds since the gate opened (leaves swing open, then fade out and hide).
   * Once called, update() no longer animates the gates on its own.
   */
  setGateElapsed(realSecondsSinceOpen: number | null): void;
  isGatesOpen(): boolean;
  update(elapsedSeconds: number, deltaSeconds?: number): void;
  dispose(): void;
}

interface TlcWallSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  pillarCount: number;
}

const GATE_OPEN_ANGLE = 1.62; // ~93 deg swing cleanly past z = +-3.5 portal lines into main courtyard sides
const GATE_ANIM_SECONDS = 1.05;
/** After the leaves finish swinging open they fade out over this long, then are hidden (clear map). */
const GATE_FADE_SECONDS = 1.5;

function buildTiledFloorRect(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): THREE.BufferGeometry {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const geo = new THREE.PlaneGeometry(w, d, 1, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(cx, 0, cz);

  // World-space stone paver UV scaling matches Lôi Đài's 40x40m courtyard density seamlessly.
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i += 1) {
    const wx = pos.getX(i);
    const wz = pos.getZ(i);
    uv.setXY(i, wx / 40 + 0.5, wz / 40 + 0.5);
  }
  uv.needsUpdate = true;
  return geo;
}

function buildRallyCrossGeometry(centerX: number, centerZ: number): THREE.BufferGeometry {
  const armLen = 3.6;
  const armWidth = 0.56;
  const height = 0.036;
  const armA = createBeveledBoxGeometry(armLen, height, armWidth, 0.015, 1);
  transformGeometry(armA, { x: centerX, y: height * 0.5 + 0.005, z: centerZ, ry: Math.PI / 4 });
  const armB = createBeveledBoxGeometry(armLen, height, armWidth, 0.015, 1);
  transformGeometry(armB, { x: centerX, y: height * 0.5 + 0.005, z: centerZ, ry: -Math.PI / 4 });
  const merged = mergeNormalized([armA, armB]);
  armA.dispose();
  armB.dispose();
  return merged;
}

function createGateLeafGeometries(): {
  woodGeo: THREE.BufferGeometry;
  ironGeo: THREE.BufferGeometry;
} {
  const leafW = TLC_GATE_HALF_WIDTH + 0.05; // 3.55m wide per leaf (centered at +leafW*0.5 from hinge)
  const leafH = 4.96;
  const leafT = 0.24;
  const centerZ = leafW * 0.5;
  const centerY = leafH * 0.5;

  const panel = createBeveledBoxGeometry(leafT, leafH, leafW, 0.025, 1);
  applyBoxSideUVs(panel, 2.0, true);
  applyVertexAO(panel, (_x, y) => (y < -2.1 ? 0.78 : y > 2.1 ? 0.85 : 1.0));
  transformGeometry(panel, { y: centerY, z: centerZ });

  const ironParts: THREE.BufferGeometry[] = [];
  // Outer vertical iron frame strips (hinge & meeting edge)
  for (const edgeZ of [0.11, leafW - 0.11]) {
    const stile = createBeveledBoxGeometry(leafT + 0.06, leafH, 0.22, 0.02, 1);
    transformGeometry(stile, { y: centerY, z: edgeZ });
    ironParts.push(stile);
  }
  // Horizontal iron reinforcement bands with heavy dome rivets on both faces
  for (const bandY of [0.32, 1.55, 2.95, 4.55]) {
    const band = createBeveledBoxGeometry(leafT + 0.075, 0.24, leafW + 0.02, 0.02, 1);
    transformGeometry(band, { y: bandY, z: centerZ });
    ironParts.push(band);

    for (let k = 0; k < 6; k += 1) {
      const rz = 0.42 + (k / 5) * (leafW - 0.84);
      for (const sideX of [-1, 1]) {
        const stud = new THREE.SphereGeometry(0.058, 6, 5);
        stud.scale(0.65, 1, 1);
        transformGeometry(stud, { x: sideX * (leafT * 0.5 + 0.038), y: bandY, z: rz });
        ironParts.push(stud);
      }
    }
  }
  // Ring knocker plate + ring near inner meeting edge on both faces
  for (const sideX of [-1, 1]) {
    const plate = new THREE.CylinderGeometry(0.22, 0.22, 0.05, 8);
    plate.rotateZ(Math.PI / 2);
    transformGeometry(plate, { x: sideX * (leafT * 0.5 + 0.025), y: 2.15, z: leafW - 0.62 });
    ironParts.push(plate);

    const ring = new THREE.TorusGeometry(0.18, 0.038, 6, 12);
    ring.rotateY(Math.PI / 2);
    transformGeometry(ring, { x: sideX * (leafT * 0.5 + 0.07), y: 1.98, z: leafW - 0.62 });
    ironParts.push(ring);
  }

  const ironGeo = mergeNormalized(ironParts);
  for (const g of ironParts) g.dispose();
  return { woodGeo: panel, ironGeo };
}

/**
 * Builds the 3D Snow Citadel fortress for Thế Lực Chiến:
 * - Main battlefield 75m x 45m + two 20m x 25m wait zones, unified grey stone tile pavement
 * - Team-colored rally X markers at (-47.5, 0) blue and (+47.5, 0) red
 * - Double-height (~5.5m wall / ~7m roof ridge) Snow Citadel walls + 8 watchtowers
 * - Two 7m wide x 5m tall fortress gates with animated wood-and-iron double doors
 * All static meshes are batched/instanced by material to keep draw calls near Lôi Đài budgets.
 */
export function createTheLucChienArena(
  textures: ArenaTextureSet,
  _sunDirection: THREE.Vector3
): TheLucChienArenaHandle {
  const group = new THREE.Group();
  group.name = 'the-luc-chien-arena';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // =========================================================================
  // 1. Grey Stone Tiled Pavement (Main 75x45m + Left/Right 20x25m Wait Zones)
  // =========================================================================
  const floorMain = buildTiledFloorRect(
    TLC_MAIN_RECT.minX - TLC_WALL_HALF_THICKNESS,
    TLC_MAIN_RECT.maxX + TLC_WALL_HALF_THICKNESS,
    TLC_MAIN_RECT.minZ - TLC_WALL_HALF_THICKNESS,
    TLC_MAIN_RECT.maxZ + TLC_WALL_HALF_THICKNESS
  );
  const floorLeftWait = buildTiledFloorRect(
    TLC_LEFT_WAIT_RECT.minX - TLC_WALL_HALF_THICKNESS,
    TLC_LEFT_WAIT_RECT.maxX + 0.1,
    TLC_LEFT_WAIT_RECT.minZ - TLC_WALL_HALF_THICKNESS,
    TLC_LEFT_WAIT_RECT.maxZ + TLC_WALL_HALF_THICKNESS
  );
  const floorRightWait = buildTiledFloorRect(
    TLC_RIGHT_WAIT_RECT.minX - 0.1,
    TLC_RIGHT_WAIT_RECT.maxX + TLC_WALL_HALF_THICKNESS,
    TLC_RIGHT_WAIT_RECT.minZ - TLC_WALL_HALF_THICKNESS,
    TLC_RIGHT_WAIT_RECT.maxZ + TLC_WALL_HALF_THICKNESS
  );
  const floorGeo = mergeNormalized([floorMain, floorLeftWait, floorRightWait]);
  floorMain.dispose();
  floorLeftWait.dispose();
  floorRightWait.dispose();
  geometries.push(floorGeo);

  const floorMat = createSurfaceMaterial('courtyard', {
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    aoMap: textures.stone.aoMap,
    color: 0xdfe3e8,
  });
  floorMat.userData.tlcUniforms = {
    uMedallionMap: { value: textures.medallion.map },
  };
  floorMat.customProgramCacheKey = () => 'hkgh-tlc-floor-v1';
  floorMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, floorMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    const u = floorMat.userData.tlcUniforms as { uMedallionMap: { value: THREE.Texture } };
    shader.uniforms.uMedallionMap = u.uMedallionMap;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTlcXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTlcXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vTlcXZ;
uniform sampler2D uMedallionMap;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec2 medUv = (vTlcXZ / 26.0) + 0.5;
  if (medUv.x >= 0.0 && medUv.x <= 1.0 && medUv.y >= 0.0 && medUv.y <= 1.0) {
    vec4 med = texture2D(uMedallionMap, vec2(medUv.x, 1.0 - medUv.y));
    diffuseColor.rgb = mix(diffuseColor.rgb, med.rgb, med.a * 0.72);
  }
  float centerCross = smoothstep(3.8, 3.2, abs(vTlcXZ.y)) * step(abs(vTlcXZ.x), 37.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.90, centerCross * 0.25);
}`
      );
  };
  materials.push(floorMat);

  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.receiveShadow = true;
  floorMesh.name = 'tlc-courtyard-floor';
  floorMesh.renderOrder = 1; // after what stands on it
  group.add(floorMesh);

  // Team Rally Point X Markers at (-47.5, 0) Blue & (+47.5, 0) Red
  const blueXGeo = buildRallyCrossGeometry(-TLC_RALLY_X, 0);
  const blueXMat = createSurfaceMaterial('courtyard', {
    color: 0x3b82f6,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.45,
    rimStrength: 0.25,
  });
  const blueXMesh = new THREE.Mesh(blueXGeo, blueXMat);
  blueXMesh.receiveShadow = true;
  blueXMesh.name = 'tlc-rally-x-blue';

  const redXGeo = buildRallyCrossGeometry(TLC_RALLY_X, 0);
  const redXMat = createSurfaceMaterial('courtyard', {
    color: 0xef4444,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.45,
    rimStrength: 0.25,
  });
  const redXMesh = new THREE.Mesh(redXGeo, redXMat);
  redXMesh.receiveShadow = true;
  redXMesh.name = 'tlc-rally-x-red';

  group.add(blueXMesh, redXMesh);
  geometries.push(blueXGeo, redXGeo);
  materials.push(blueXMat, redXMat);

  // =========================================================================
  // 2. Double-Height Fortress Walls, 8 Corner Towers & 2 Fortress Gatehouses
  // =========================================================================
  const stoneGeos: THREE.BufferGeometry[] = [];
  const plasterGeos: THREE.BufferGeometry[] = [];
  const crimsonGeos: THREE.BufferGeometry[] = [];
  const lacquerGeos: THREE.BufferGeometry[] = [];
  const woodGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const fasciaGeos: THREE.BufferGeometry[] = [];
  const ridgeGeos: THREE.BufferGeometry[] = [];
  const snowGeos: THREE.BufferGeometry[] = [];
  const goldGeos: THREE.BufferGeometry[] = [];
  const lanternGeos: THREE.BufferGeometry[] = [];

  const plinthMatrices: THREE.Matrix4[] = [];
  const dougongMatrices: THREE.Matrix4[] = [];
  const eaveMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  // Outer wall centers sit strictly at courtyard inner edge + TLC_WALL_HALF_THICKNESS (0.66m)
  // so inner wall plinth faces align with spec borders; divider walls center at +-37.5.
  const gateX = TLC_MAIN_RECT.maxX; // 37.5
  const mainWallX = gateX;
  const mainWallZ = TLC_MAIN_RECT.maxZ + TLC_WALL_HALF_THICKNESS; // 23.16 -> inner face at +-22.5
  const waitWallX = TLC_RIGHT_WAIT_RECT.maxX + TLC_WALL_HALF_THICKNESS; // 58.16 -> inner face at +-57.5
  const waitWallZ = TLC_RIGHT_WAIT_RECT.maxZ + TLC_WALL_HALF_THICKNESS; // 13.16 -> inner face at +-12.5

  const segments: TlcWallSegment[] = [
    // Main courtyard North & South fortress walls
    { x1: -mainWallX, z1: -mainWallZ, x2: mainWallX, z2: -mainWallZ, pillarCount: 14 },
    { x1: -mainWallX, z1: mainWallZ, x2: mainWallX, z2: mainWallZ, pillarCount: 14 },
    // West divider wings at x = -37.5 (leaving [-3.5, 3.5] open for West Gate)
    { x1: -gateX, z1: -mainWallZ + 0.3, x2: -gateX, z2: -4.2, pillarCount: 4 },
    { x1: -gateX, z1: 4.2, x2: -gateX, z2: mainWallZ - 0.3, pillarCount: 4 },
    // East divider wings at x = +37.5 (leaving [-3.5, 3.5] open for East Gate)
    { x1: gateX, z1: -mainWallZ + 0.3, x2: gateX, z2: -4.2, pillarCount: 4 },
    { x1: gateX, z1: 4.2, x2: gateX, z2: mainWallZ - 0.3, pillarCount: 4 },
    // Left Wait Zone enclosure ([-58.16, -37.5] x [-13.16, 13.16], 20m x 25m inner walkable zone)
    { x1: -waitWallX, z1: -waitWallZ, x2: -gateX + 0.3, z2: -waitWallZ, pillarCount: 5 },
    { x1: -waitWallX, z1: waitWallZ, x2: -gateX + 0.3, z2: waitWallZ, pillarCount: 5 },
    { x1: -waitWallX, z1: -waitWallZ, x2: -waitWallX, z2: waitWallZ, pillarCount: 6 },
    // Right Wait Zone enclosure ([37.5, 58.16] x [-13.16, 13.16], 20m x 25m inner walkable zone)
    { x1: gateX - 0.3, z1: -waitWallZ, x2: waitWallX, z2: -waitWallZ, pillarCount: 5 },
    { x1: gateX - 0.3, z1: waitWallZ, x2: waitWallX, z2: waitWallZ, pillarCount: 5 },
    { x1: waitWallX, z1: -waitWallZ, x2: waitWallX, z2: waitWallZ, pillarCount: 6 },
  ];

  // Wall heights: 2x Lôi Đài (Lôi Đài wall top = 2.75m, roof ridge = 3.60m -> TLC wall top = 5.50m, ridge = 6.95m)
  const PLINTH_H = 0.95;
  const WALL_H = 4.20;
  const LINTEL_H = 0.35;
  const WALL_TOP_Y = PLINTH_H + WALL_H + LINTEL_H; // 5.50m

  for (const seg of segments) {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(-dz, dx);
    const cx = (seg.x1 + seg.x2) * 0.5;
    const cz = (seg.z1 + seg.z2) * 0.5;

    const plinth = createBeveledBoxGeometry(len, PLINTH_H, 1.32, 0.06, 1);
    applyBoxSideUVs(plinth, 2.2, false);
    applyVertexAO(plinth, (_x, y) => (y < -0.32 ? 0.72 : 0.98));
    transformGeometry(plinth, { x: cx, y: PLINTH_H * 0.5, z: cz, ry: angle });
    stoneGeos.push(plinth);

    const wall = createBeveledBoxGeometry(Math.max(0.5, len - 0.1), WALL_H, 0.88, 0.035, 1);
    applyBoxSideUVs(wall, 3.2, true);
    applyVertexAO(wall, (_x, y) => (y < -1.65 ? 0.78 : y > 1.65 ? 0.82 : 1.0));
    transformGeometry(wall, { x: cx, y: PLINTH_H + WALL_H * 0.5, z: cz, ry: angle });
    plasterGeos.push(wall);

    const lintel = createBeveledBoxGeometry(len, LINTEL_H, 1.12, 0.035, 1);
    applyBoxSideUVs(lintel, 2.0, false);
    applyVertexAO(lintel, (_x, y) => (y > 0.08 ? 0.80 : 0.96));
    transformGeometry(lintel, { x: cx, y: PLINTH_H + WALL_H + LINTEL_H * 0.5, z: cz, ry: angle });
    woodGeos.push(lintel);

    for (let i = 0; i < seg.pillarCount; i += 1) {
      const f = seg.pillarCount > 1 ? i / (seg.pillarCount - 1) - 0.5 : 0;
      const localX = f * Math.max(0.4, len - 1.2);
      const px = cx + Math.cos(angle) * localX;
      const pz = cz - Math.sin(angle) * localX;

      const pillar = new THREE.CylinderGeometry(0.22, 0.25, WALL_H + 0.12, 10);
      transformGeometry(pillar, { x: px, y: PLINTH_H + WALL_H * 0.5, z: pz });
      crimsonGeos.push(pillar);

      dummy.position.set(px, PLINTH_H * 0.85, pz);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(0.95, 0.95, 0.95);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());
    }

    const wallRoofLen = len + 0.6;
    const wallRoofSpan = 2.6;
    const wallRoof = createWallGableRoofParts(wallRoofLen, wallRoofSpan, 1.45);
    transformGeometry(wallRoof.roofGeo, { x: cx, y: WALL_TOP_Y, z: cz, ry: angle });
    transformGeometry(wallRoof.fasciaGeo, { x: cx, y: WALL_TOP_Y, z: cz, ry: angle });
    transformGeometry(wallRoof.ridgeGeo, { x: cx, y: WALL_TOP_Y, z: cz, ry: angle });
    transformGeometry(wallRoof.snowGeo, { x: cx, y: WALL_TOP_Y, z: cz, ry: angle });
    roofGeos.push(wallRoof.roofGeo);
    fasciaGeos.push(wallRoof.fasciaGeo);
    ridgeGeos.push(wallRoof.ridgeGeo);
    snowGeos.push(wallRoof.snowGeo);

    const eaveCount = Math.max(3, Math.floor(wallRoofLen / 1.35));
    const halfSpan = wallRoofSpan * 0.5;
    for (const sideSign of [-1, 1]) {
      for (let i = 0; i < eaveCount; i += 1) {
        const localX = (-0.5 + (i + 0.5) / eaveCount) * (wallRoofLen - 0.45);
        const localZ = sideSign * halfSpan;
        const wx = cx + Math.cos(angle) * localX + Math.sin(angle) * localZ;
        const wz = cz - Math.sin(angle) * localX + Math.cos(angle) * localZ;
        dummy.position.set(wx, WALL_TOP_Y + 0.06, wz);
        dummy.rotation.set(0.16, angle + (sideSign > 0 ? 0 : Math.PI), 0);
        dummy.scale.setScalar(0.86);
        dummy.updateMatrix();
        eaveMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // 8 Corner Watchtowers positioned so tower podiums stay flush with inner wall corners (never protrude inside)
  const TOWER_BASE_HALF = 1.8;
  const mainTowerX = gateX - TLC_WALL_HALF_THICKNESS + TOWER_BASE_HALF;
  const mainTowerZ = TLC_MAIN_RECT.maxZ + TOWER_BASE_HALF;
  const waitTowerX = TLC_RIGHT_WAIT_RECT.maxX + TOWER_BASE_HALF;
  const waitTowerZ = TLC_RIGHT_WAIT_RECT.maxZ + TOWER_BASE_HALF;
  const cornerCoords: Array<[number, number]> = [
    [-mainTowerX, -mainTowerZ],
    [mainTowerX, -mainTowerZ],
    [-mainTowerX, mainTowerZ],
    [mainTowerX, mainTowerZ],
    [-waitTowerX, -waitTowerZ],
    [-waitTowerX, waitTowerZ],
    [waitTowerX, -waitTowerZ],
    [waitTowerX, waitTowerZ],
  ];

  for (const [kx, kz] of cornerCoords) {
    const base1 = createBeveledBoxGeometry(3.6, 0.65, 3.6, 0.06, 1);
    applyBoxSideUVs(base1, 2.0, false);
    applyVertexAO(base1, (_x, y) => (y < -0.2 ? 0.72 : 0.96));
    transformGeometry(base1, { x: kx, y: 0.325, z: kz });
    stoneGeos.push(base1);

    const base2 = createBeveledBoxGeometry(3.1, 0.5, 3.1, 0.05, 1);
    applyBoxSideUVs(base2, 2.0, false);
    applyVertexAO(base2, (_x, y) => (y < -0.15 ? 0.76 : 0.98));
    transformGeometry(base2, { x: kx, y: 0.9, z: kz });
    stoneGeos.push(base2);

    const core = createBeveledBoxGeometry(2.45, 4.75, 2.45, 0.04, 1);
    applyBoxSideUVs(core, 2.8, true);
    applyVertexAO(core, (_x, y) => (y < -1.9 ? 0.78 : y > 1.9 ? 0.80 : 1.0));
    transformGeometry(core, { x: kx, y: 1.15 + 2.375, z: kz });
    plasterGeos.push(core);

    const collar = createBeveledBoxGeometry(2.95, 0.34, 2.95, 0.04, 1);
    applyBoxSideUVs(collar, 2.0, false);
    transformGeometry(collar, { x: kx, y: 5.85, z: kz });
    woodGeos.push(collar);

    const colOff = 1.28;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as Array<[number, number]>) {
      const colX = kx + sx * colOff;
      const colZ = kz + sz * colOff;
      const col = new THREE.CylinderGeometry(0.21, 0.24, 4.55, 10);
      transformGeometry(col, { x: colX, y: 1.32 + 2.275, z: colZ });
      crimsonGeos.push(col);

      dummy.position.set(colX, 1.15, colZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.92, 0.94, 0.92);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());
    }

    const towerRoof = createCurvedHipRoofParts({
      width: 4.4,
      depth: 4.4,
      height: 1.85,
      eaveLift: 0.62,
      cornerFlare: 0.38,
      thickness: 0.14,
      includeSnow: true,
      includeRidges: true,
      segAlong: 7,
      segSlope: 4,
    });
    const tRoofY = 5.95;
    transformGeometry(towerRoof.roofGeo, { x: kx, y: tRoofY, z: kz });
    transformGeometry(towerRoof.fasciaGeo, { x: kx, y: tRoofY, z: kz });
    transformGeometry(towerRoof.ridgeGeo, { x: kx, y: tRoofY, z: kz });
    if (towerRoof.snowGeo) {
      transformGeometry(towerRoof.snowGeo, { x: kx, y: tRoofY, z: kz });
      snowGeos.push(towerRoof.snowGeo);
    }
    roofGeos.push(towerRoof.roofGeo);
    fasciaGeos.push(towerRoof.fasciaGeo);
    ridgeGeos.push(towerRoof.ridgeGeo);

    const finial = new THREE.SphereGeometry(0.18, 8, 6);
    transformGeometry(finial, { x: kx, y: tRoofY + 2.02, z: kz });
    goldGeos.push(finial);
  }

  // =========================================================================
  // 3. Two 7m-wide x 5m-high Fortress Gates (x = -37.5 and x = +37.5)
  // =========================================================================
  for (const side of [-1, 1]) {
    const gx = side * gateX;

    // Massive stone archway flanking piers outside z = ±3.5, matching 1.32m wall thickness cleanly
    for (const zSide of [-1, 1]) {
      const pierZ = zSide * 4.2;
      const pierBase = createBeveledBoxGeometry(TLC_WALL_HALF_THICKNESS * 2, 1.05, 1.4, 0.06, 1);
      applyBoxSideUVs(pierBase, 1.6, false);
      applyVertexAO(pierBase, (_x, y) => (y < -0.35 ? 0.72 : 0.98));
      transformGeometry(pierBase, { x: gx, y: 0.525, z: pierZ });
      stoneGeos.push(pierBase);

      const pierCore = createBeveledBoxGeometry(1.04, 4.15, 1.18, 0.04, 1);
      applyBoxSideUVs(pierCore, 2.4, true);
      applyVertexAO(pierCore, (_x, y) => (y < -1.5 ? 0.78 : y > 1.5 ? 0.84 : 1.0));
      transformGeometry(pierCore, { x: gx, y: 1.05 + 2.075, z: pierZ });
      plasterGeos.push(pierCore);

      // Pair of thick crimson gate pillars flanking both faces within +-0.66m wall envelope
      for (const xFace of [-0.46, 0.46]) {
        const px = gx + xFace;
        const pz = zSide * 3.85;
        const drum = new THREE.CylinderGeometry(0.18, 0.2, 0.45, 10);
        transformGeometry(drum, { x: px, y: 0.225, z: pz });
        stoneGeos.push(drum);

        dummy.position.set(px, 0.42, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.58, 1.04, 0.58);
        dummy.updateMatrix();
        plinthMatrices.push(dummy.matrix.clone());

        const col = new THREE.CylinderGeometry(0.16, 0.18, 4.95, 12);
        transformGeometry(col, { x: px, y: 0.62 + 2.475, z: pz });
        crimsonGeos.push(col);

        dummy.position.set(px, 5.45, pz);
        dummy.rotation.set(0, xFace > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
        dummy.scale.setScalar(1.0);
        dummy.updateMatrix();
        dougongMatrices.push(dummy.matrix.clone());
      }

      // Decorative arch corner spandrel corbel tucked outside z = ±3.5, high up at y >= 4.4m
      const corbel = createBeveledBoxGeometry(0.62, 0.65, 0.72, 0.03, 1);
      transformGeometry(corbel, { x: gx, y: 4.82, z: zSide * 3.35 });
      woodGeos.push(corbel);

      // Hanging gatehouse palace lanterns flanking portal high above ground
      for (const xFace of [-1.05, 1.05]) {
        const lx = gx + xFace;
        const lz = zSide * 3.85;
        const cap = new THREE.CylinderGeometry(0.18, 0.22, 0.10, 8);
        transformGeometry(cap, { x: lx, y: 4.65, z: lz });
        const bot = new THREE.CylinderGeometry(0.18, 0.14, 0.10, 8);
        transformGeometry(bot, { x: lx, y: 4.10, z: lz });
        woodGeos.push(cap, bot);

        const globe = new THREE.CylinderGeometry(0.22, 0.20, 0.46, 10);
        transformGeometry(globe, { x: lx, y: 4.38, z: lz });
        lanternGeos.push(globe);
      }
    }

    // Clear 5.0m archway lintel + crimson lacquer gate frieze + upper eave beam (y = 5.00..6.45m)
    const archLowerBeam = createBeveledBoxGeometry(1.75, 0.44, 8.6, 0.04, 1);
    applyBoxSideUVs(archLowerBeam, 2.0, false);
    transformGeometry(archLowerBeam, { x: gx, y: 5.22, z: 0 }); // bottom soffit strictly at y = 5.00m!
    woodGeos.push(archLowerBeam);

    const archFrieze = createBeveledBoxGeometry(1.25, 0.68, 7.6, 0.03, 1);
    applyBoxSideUVs(archFrieze, 1.8, false);
    transformGeometry(archFrieze, { x: gx, y: 5.76, z: 0 });
    lacquerGeos.push(archFrieze);

    // Ornate golden central plaque on both faces of the gatehouse frieze
    for (const faceSign of [-1, 1]) {
      const plaque = createBeveledBoxGeometry(0.16, 0.56, 2.25, 0.03, 1);
      transformGeometry(plaque, { x: gx + faceSign * 0.66, y: 5.78, z: 0 });
      goldGeos.push(plaque);
    }

    const archUpperBeam = createBeveledBoxGeometry(2.15, 0.36, 9.4, 0.04, 1);
    applyBoxSideUVs(archUpperBeam, 2.0, false);
    transformGeometry(archUpperBeam, { x: gx, y: 6.26, z: 0 });
    woodGeos.push(archUpperBeam);

    // Gatehouse Curved Overhanging Hip Roof (oriented with ridge running along Z over the 7m gate)
    const gateRoof = createCurvedHipRoofParts({
      width: 11.4,
      depth: 3.7,
      height: 2.35,
      eaveLift: 0.72,
      cornerFlare: 0.44,
      thickness: 0.16,
      includeSnow: true,
      includeRidges: true,
      segAlong: 10,
      segSlope: 5,
    });
    const gateRoofY = 6.40;
    const gateRoofOpts = { x: gx, y: gateRoofY, z: 0, ry: Math.PI / 2 };
    transformGeometry(gateRoof.roofGeo, gateRoofOpts);
    transformGeometry(gateRoof.fasciaGeo, gateRoofOpts);
    transformGeometry(gateRoof.ridgeGeo, gateRoofOpts);
    if (gateRoof.snowGeo) {
      transformGeometry(gateRoof.snowGeo, gateRoofOpts);
      snowGeos.push(gateRoof.snowGeo);
    }
    roofGeos.push(gateRoof.roofGeo);
    fasciaGeos.push(gateRoof.fasciaGeo);
    ridgeGeos.push(gateRoof.ridgeGeo);

    // Gold ridge jewel & upturned corner finials on gatehouse crown
    const crownJewel = new THREE.SphereGeometry(0.24, 10, 8);
    transformGeometry(crownJewel, { x: gx, y: gateRoofY + 2.52, z: 0 });
    goldGeos.push(crownJewel);
    for (const zEnd of [-1, 1]) {
      const orb = new THREE.SphereGeometry(0.17, 8, 6);
      transformGeometry(orb, { x: gx, y: gateRoofY + 2.48, z: zEnd * 3.85 });
      goldGeos.push(orb);
    }

    // Eave medallions along gatehouse East & West eaves
    for (const mat of sampleHipRoofEaveMedallionMatrices({
      width: 11.4,
      depth: 3.7,
      height: 2.35,
      eaveLift: 0.72,
      cornerFlare: 0.44,
      originX: 0,
      originY: 0,
      originZ: 0,
      spacing: 0.65,
      sides: ['front', 'back'],
    })) {
      const m = new THREE.Matrix4().makeRotationY(Math.PI / 2);
      m.premultiply(new THREE.Matrix4().makeTranslation(gx, gateRoofY, 0));
      m.multiply(mat);
      eaveMatrices.push(m);
    }
  }

  // Merge all static architectural parts by material (zero per-part draw call explosion!)
  const pushStaticBatch = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    name: string,
    castShadow: boolean,
    withOutline = false
  ): void => {
    if (geos.length === 0) return;
    const merged = mergeNormalized(geos);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometries.push(merged);
    materials.push(mat);

    if (withOutline) {
      const outline = createOutlineMesh(mesh, { thickness: 0.02, distanceScale: 0.0012 });
      group.add(outline);
      geometries.push(outline.geometry);
      materials.push(outline.material as THREE.Material);
    }
  };

  pushStaticBatch(
    stoneGeos,
    createSurfaceMaterial('stone', {
      map: textures.carvedStone.map,
      normalMap: textures.carvedStone.normalMap,
      aoMap: textures.carvedStone.aoMap,
      vertexColors: true,
    }),
    'tlc-stone',
    true
  );
  pushStaticBatch(
    plasterGeos,
    createSurfaceMaterial('plaster', {
      map: textures.plaster.map,
      normalMap: textures.plaster.normalMap,
      aoMap: textures.plaster.aoMap,
      vertexColors: true,
    }),
    'tlc-plaster',
    true
  );
  pushStaticBatch(
    crimsonGeos,
    createSurfaceMaterial('crimsonWood', {
      map: textures.crimsonColumn.map,
      normalMap: textures.crimsonColumn.normalMap,
      aoMap: textures.crimsonColumn.aoMap,
    }),
    'tlc-crimson',
    false
  );
  pushStaticBatch(
    lacquerGeos,
    createSurfaceMaterial('crimsonLacquer', {
      map: textures.crimsonLacquer.map,
      normalMap: textures.crimsonLacquer.normalMap,
      aoMap: textures.crimsonLacquer.aoMap,
    }),
    'tlc-lacquer',
    false
  );
  pushStaticBatch(
    woodGeos,
    createSurfaceMaterial('wood', {
      map: textures.wood.map,
      normalMap: textures.wood.normalMap,
      aoMap: textures.wood.aoMap,
      vertexColors: true,
    }),
    'tlc-wood',
    true
  );
  pushStaticBatch(
    roofGeos,
    createSurfaceMaterial('roofTile', {
      map: textures.roofTile.map,
      normalMap: textures.roofTile.normalMap,
      aoMap: textures.roofTile.aoMap,
    }),
    'tlc-roofs',
    true,
    true
  );
  pushStaticBatch(
    fasciaGeos,
    createSurfaceMaterial('crimsonLacquer', {
      color: PALETTE.roofFascia,
      rimStrength: 0.14,
    }),
    'tlc-fascia',
    false
  );
  pushStaticBatch(
    ridgeGeos,
    createSurfaceMaterial('roofTile', {
      color: PALETTE.roofTileDark,
      normalScale: 0.65,
      rimStrength: 0.2,
    }),
    'tlc-ridges',
    false
  );
  pushStaticBatch(
    snowGeos,
    createSurfaceMaterial('snow', {
      map: textures.snow.map,
      normalMap: textures.snow.normalMap,
    }),
    'tlc-snow',
    false
  );
  pushStaticBatch(goldGeos, createSurfaceMaterial('gold', {}), 'tlc-gold', false);
  pushStaticBatch(
    lanternGeos,
    createSurfaceMaterial('lantern', {
      map: textures.lantern.map,
      emissive: 0xff8c28,
      emissiveMap: textures.lantern.emissiveMap,
      emissiveIntensity: 1.5,
      rimStrength: 0.12,
    }),
    'tlc-lanterns',
    false
  );

  if (plinthMatrices.length > 0) {
    const plinthGeo = createColumnPlinthGeometry();
    const plinthMat = createSurfaceMaterial('stone', {
      color: PALETTE.stoneLight,
      vertexColors: true,
    });
    const plinthInst = new THREE.InstancedMesh(plinthGeo, plinthMat, plinthMatrices.length);
    plinthInst.name = 'tlc-column-plinths';
    plinthInst.castShadow = false;
    plinthInst.receiveShadow = true;
    plinthMatrices.forEach((m, i) => plinthInst.setMatrixAt(i, m));
    plinthInst.instanceMatrix.needsUpdate = true;
    group.add(plinthInst);
    geometries.push(plinthGeo);
    materials.push(plinthMat);
  }

  if (dougongMatrices.length > 0) {
    const dgGeo = createDougongClusterGeometry();
    const dgMat = createSurfaceMaterial('crimsonLacquer', {
      color: 0x8f2424,
      vertexColors: true,
    });
    const dgInst = new THREE.InstancedMesh(dgGeo, dgMat, dougongMatrices.length);
    dgInst.name = 'tlc-dougong';
    dgInst.castShadow = false;
    dgInst.receiveShadow = true;
    dougongMatrices.forEach((m, i) => dgInst.setMatrixAt(i, m));
    dgInst.instanceMatrix.needsUpdate = true;
    group.add(dgInst);
    geometries.push(dgGeo);
    materials.push(dgMat);
  }

  if (eaveMatrices.length > 0) {
    const eaveGeo = createEaveTileCapGeometry();
    const eaveMat = createSurfaceMaterial('eaveTile', {
      map: textures.eaveTile.map,
      normalMap: textures.eaveTile.normalMap,
      aoMap: textures.eaveTile.aoMap,
    });
    const eaveInst = new THREE.InstancedMesh(eaveGeo, eaveMat, eaveMatrices.length);
    eaveInst.name = 'tlc-eave-medallions';
    eaveInst.castShadow = false;
    eaveInst.receiveShadow = true;
    eaveMatrices.forEach((m, i) => eaveInst.setMatrixAt(i, m));
    eaveInst.instanceMatrix.needsUpdate = true;
    group.add(eaveInst);
    geometries.push(eaveGeo);
    materials.push(eaveMat);
  }

  // =========================================================================
  // 4. Animated Wood + Iron Double Gate Leaves (4 leaves, shared geometry)
  // =========================================================================
  const leafGeos = createGateLeafGeometries();
  const leafWoodMat = createSurfaceMaterial('door', {
    map: textures.door.map,
    normalMap: textures.door.normalMap,
    aoMap: textures.door.aoMap,
  });
  const leafIronMat = createSurfaceMaterial('bronze', {
    map: textures.bronze.map,
    normalMap: textures.bronze.normalMap,
    aoMap: textures.bronze.aoMap,
    color: 0x454b54,
    specularStrength: 0.48,
    shininess: 36,
    specularColor: 0xd0d8e8,
    rimStrength: 0.16,
  });
  geometries.push(leafGeos.woodGeo, leafGeos.ironGeo);
  materials.push(leafWoodMat, leafIronMat);

  const createLeafPivot = (name: string, px: number, pz: number, southLeaf: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = name;
    markLiveShadow(pivot);
    pivot.position.set(px, 0, pz);

    const holder = new THREE.Group();
    if (southLeaf) {
      holder.rotation.y = Math.PI;
    }
    const woodMesh = new THREE.Mesh(leafGeos.woodGeo, leafWoodMat);
    woodMesh.castShadow = true;
    woodMesh.receiveShadow = true;
    const ironMesh = new THREE.Mesh(leafGeos.ironGeo, leafIronMat);
    ironMesh.castShadow = true;
    ironMesh.receiveShadow = true;
    holder.add(woodMesh, ironMesh);
    pivot.add(holder);
    group.add(pivot);
    return pivot;
  };

  const westNorthLeaf = createLeafPivot('tlc-gate-west-north', -gateX, -TLC_GATE_HALF_WIDTH, false);
  const westSouthLeaf = createLeafPivot('tlc-gate-west-south', -gateX, TLC_GATE_HALF_WIDTH, true);
  const eastNorthLeaf = createLeafPivot('tlc-gate-east-north', gateX, -TLC_GATE_HALF_WIDTH, false);
  const eastSouthLeaf = createLeafPivot('tlc-gate-east-south', gateX, TLC_GATE_HALF_WIDTH, true);

  let targetOpen = false;
  let openProgress = 0;
  /** 0 = fully visible, 1 = faded out and hidden. Only advances once the leaves are fully open. */
  let fadeProgress = 0;
  /** 16j: true once match time drives the gates (setGateElapsed); update() then leaves them alone. */
  let timeDriven = false;
  const leafPivots = [westNorthLeaf, westSouthLeaf, eastNorthLeaf, eastSouthLeaf];

  const syncLeafFade = (): void => {
    const f = Math.max(0, Math.min(1, fadeProgress));
    const fading = f > 0 && f < 1;
    for (const m of [leafWoodMat, leafIronMat]) {
      m.transparent = fading;
      m.depthWrite = !fading;
      m.opacity = 1 - f;
    }
    for (const p of leafPivots) p.visible = f < 1;
  };

  const syncLeafRotations = (): void => {
    // Cubic ease-in-out for heavy fortress timber doors
    const t = Math.max(0, Math.min(1, openProgress));
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const angle = eased * GATE_OPEN_ANGLE;
    westNorthLeaf.rotation.y = angle;
    westSouthLeaf.rotation.y = -angle;
    eastNorthLeaf.rotation.y = -angle;
    eastSouthLeaf.rotation.y = angle;
    for (const p of [westNorthLeaf, westSouthLeaf, eastNorthLeaf, eastSouthLeaf]) {
      p.updateMatrixWorld(true);
    }
  };
  syncLeafRotations();

  // Freeze static scene nodes (everything except animated gate leaf pivots)
  for (const child of group.children) {
    if (
      child === westNorthLeaf ||
      child === westSouthLeaf ||
      child === eastNorthLeaf ||
      child === eastSouthLeaf
    ) {
      continue;
    }
    child.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  return {
    group,
    setGatesOpen(open: boolean, instant = false): void {
      targetOpen = open;
      if (instant) {
        openProgress = open ? 1 : 0;
        syncLeafRotations();
      }
      if (!open || instant) fadeProgress = open ? 1 : 0;
      syncLeafFade();
    },
    setGateElapsed(realSecondsSinceOpen: number | null): void {
      timeDriven = true;
      const open = realSecondsSinceOpen !== null && realSecondsSinceOpen >= 0;
      targetOpen = open;
      const s = open ? realSecondsSinceOpen : 0;
      const nextOpen = open ? Math.min(1, s / GATE_ANIM_SECONDS) : 0;
      const nextFade = open ? Math.max(0, Math.min(1, (s - GATE_ANIM_SECONDS) / GATE_FADE_SECONDS)) : 0;
      if (nextOpen !== openProgress) {
        openProgress = nextOpen;
        syncLeafRotations();
      }
      if (nextFade !== fadeProgress) {
        fadeProgress = nextFade;
        syncLeafFade();
      }
    },
    isGatesOpen(): boolean {
      return targetOpen;
    },
    update(_elapsedSeconds: number, deltaSeconds = 0): void {
      if (timeDriven) return;
      const targetVal = targetOpen ? 1 : 0;
      if (Math.abs(openProgress - targetVal) > 1e-4) {
        const step = Math.max(1e-4, deltaSeconds / GATE_ANIM_SECONDS);
        if (targetVal > openProgress) {
          openProgress = Math.min(1, openProgress + step);
        } else {
          openProgress = Math.max(0, openProgress - step);
        }
        syncLeafRotations();
      }
      if (targetOpen && openProgress >= 1 && fadeProgress < 1) {
        fadeProgress = Math.min(1, fadeProgress + deltaSeconds / GATE_FADE_SECONDS);
        syncLeafFade();
      }
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
