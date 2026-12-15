import * as THREE from 'three';
import type { SimMatchMode } from '../../sim/types';
import { PALETTE } from '../palette';
import { createSurfaceMaterial } from '../materials';
import {
  applyBoxSideUVs,
  createBeveledBoxGeometry,
  createCurvedHipRoofParts,
  mergeNormalized,
  transformGeometry,
} from './geometryUtils';

export interface BackdropHandle {
  group: THREE.Group;
  dispose(): void;
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function outerHillHeight(x: number, z: number, mode: SimMatchMode = 'loiDai'): number {
  const boxDist =
    mode === 'tamLo'
      ? Math.max(0, Math.max(Math.abs(x), Math.abs(z)) - 82.0)
      : mode === 'theLucChien'
        ? Math.max(Math.max(0, Math.abs(x) - 62.0), Math.max(0, Math.abs(z) - 27.0))
        : Math.max(0, Math.max(Math.abs(x), Math.abs(z)) - 22.5);
  if (boxDist <= 0) return -0.06;
  const t = Math.min(1, boxDist / 55);
  const wave =
    Math.sin(x * 0.045) * Math.cos(z * 0.045) * 2.2 +
    Math.sin(x * 0.09 + z * 0.07) * 1.1;
  return -0.04 + t * t * 6.5 + t * Math.max(0, wave);
}

/**
 * Builds the pale blue daytime sky gradient dome, undulating snowy outer terrain,
 * and distant misty trees & pavilion rooftops outside the courtyard walls.
 */
export function createArenaBackdrop(
  sunDirection: THREE.Vector3,
  mode: SimMatchMode = 'loiDai'
): BackdropHandle {
  const isTlc = mode === 'theLucChien';
  const isTamLo = mode === 'tamLo';
  const group = new THREE.Group();
  group.name = 'arena-backdrop';
  const resources: Array<{ dispose(): void }> = [];

  // 1. Daytime Sky Gradient Dome
  const skyGeo = new THREE.SphereGeometry(isTamLo ? 260 : isTlc ? 195 : 145, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(PALETTE.skyZenith) },
      uMid: { value: new THREE.Color(PALETTE.skyMid) },
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uSunColor: { value: new THREE.Color(PALETTE.sunGlow) },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
varying vec3 vDir;

void main() {
  float h = clamp(vDir.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
  col = mix(col, uZenith, smoothstep(0.26, 0.88, h));

  // Soft warm winter sun halo
  float sunDot = max(dot(normalize(vDir), uSunDir), 0.0);
  float halo = pow(sunDot, 16.0) * 0.22 + pow(sunDot, 160.0) * 0.55;
  col += uSunColor * halo;

  gl_FragColor = vec4(col, 1.0);
}`,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'sky-dome';
  skyMesh.layers.set(2);
  group.add(skyMesh);
  resources.push(skyGeo, skyMat);

  // 2. Outer Undulating Terrain Skirt
  const outerSize = isTamLo ? 440 : isTlc ? 340 : 240;
  const outerGroundGeo = new THREE.PlaneGeometry(outerSize, outerSize, 48, 48);
  outerGroundGeo.rotateX(-Math.PI / 2);
  const ogPos = outerGroundGeo.getAttribute('position');
  for (let i = 0; i < ogPos.count; i++) {
    const x = ogPos.getX(i);
    const z = ogPos.getZ(i);
    ogPos.setY(i, outerHillHeight(x, z, mode));
  }
  outerGroundGeo.computeVertexNormals();

  const outerGroundMat = createSurfaceMaterial(isTamLo ? 'courtyard' : 'snow', {
    color: isTamLo ? 0x1b301f : PALETTE.snowTint,
    repeat: [16, 16],
    rimStrength: 0,
    specularStrength: 0.05,
  });
  const outerGroundMesh = new THREE.Mesh(outerGroundGeo, outerGroundMat);
  outerGroundMesh.receiveShadow = true;
  outerGroundMesh.name = 'outer-snow-terrain';
  group.add(outerGroundMesh);
  resources.push(outerGroundGeo, outerGroundMat);

  // 3. Distant Outer Snow-Covered Pines (InstancedMesh)
  const rng = makeSeededRng(202612);
  const treePositions: Array<{ x: number; y: number; z: number; s: number; ry: number }> = [];

  for (let i = 0; i < (isTamLo || isTlc ? 200 : 120) && treePositions.length < 88; i++) {
    const angle = rng() * Math.PI * 2;
    const radius = isTamLo ? 92 + rng() * 76 : isTlc ? 34 + rng() * 82 : 26.5 + rng() * 52;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    if (isTamLo) {
      if (Math.abs(x) < 84 && Math.abs(z) < 84) continue;
    } else if (isTlc) {
      if (Math.abs(x) < 64.5 && Math.abs(z) < 29.5) continue;
    } else {
      // Keep North Hall & South Gate approaches visually clear
      if (Math.abs(x) < 13.5 && z < -18 && z > -37) continue;
      if (Math.abs(x) < 6.5 && z > 19 && z < 34) continue;
    }

    const y = outerHillHeight(x, z, mode) - 0.15;
    treePositions.push({
      x,
      y,
      z,
      s: 0.85 + rng() * 0.95,
      ry: rng() * Math.PI * 2,
    });
  }

  const dTrunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 1.4, 7);
  transformGeometry(dTrunkGeo, { y: 0.7 });

  const dFol1 = new THREE.ConeGeometry(1.55, 2.2, 9);
  transformGeometry(dFol1, { y: 2.0 });
  const dFol2 = new THREE.ConeGeometry(1.22, 1.9, 9);
  transformGeometry(dFol2, { y: 3.1 });
  const dFol3 = new THREE.ConeGeometry(0.85, 1.6, 9);
  transformGeometry(dFol3, { y: 4.1 });
  const dFolGeo = mergeNormalized([dFol1, dFol2, dFol3]);
  dFol1.dispose();
  dFol2.dispose();
  dFol3.dispose();

  const dSnow1 = new THREE.ConeGeometry(1.38, 1.35, 9);
  transformGeometry(dSnow1, { y: 2.48 });
  const dSnow2 = new THREE.ConeGeometry(1.06, 1.15, 9);
  transformGeometry(dSnow2, { y: 3.52 });
  const dSnow3 = new THREE.ConeGeometry(0.74, 1.02, 9);
  transformGeometry(dSnow3, { y: 4.46 });
  const dSnowGeo = mergeNormalized([dSnow1, dSnow2, dSnow3]);
  dSnow1.dispose();
  dSnow2.dispose();
  dSnow3.dispose();

  const dTrunkMat = createSurfaceMaterial('wood', { color: PALETTE.woodDark, rimStrength: 0, specularStrength: 0 });
  const dFolMat = createSurfaceMaterial('pine', { color: 0xb6d9c6, normalScale: 0.3, rimStrength: 0.06, specularStrength: 0 });
  const dSnowMat = createSurfaceMaterial('snow', { color: PALETTE.snow, normalScale: 0.25, rimStrength: 0, specularStrength: 0 });

  const tCount = treePositions.length;
  const dTrunkInst = new THREE.InstancedMesh(dTrunkGeo, dTrunkMat, tCount);
  const dFolInst = new THREE.InstancedMesh(dFolGeo, dFolMat, tCount);
  const dSnowInst = new THREE.InstancedMesh(dSnowGeo, dSnowMat, tCount);
  dTrunkInst.name = 'outer-pines-trunks';
  dFolInst.name = 'outer-pines-foliage';
  dSnowInst.name = 'outer-pines-snow';

  const dummy = new THREE.Object3D();
  treePositions.forEach((tp, i) => {
    dummy.position.set(tp.x, tp.y, tp.z);
    dummy.rotation.set(0, tp.ry, 0);
    dummy.scale.setScalar(tp.s);
    dummy.updateMatrix();
    dTrunkInst.setMatrixAt(i, dummy.matrix);
    dFolInst.setMatrixAt(i, dummy.matrix);
    dSnowInst.setMatrixAt(i, dummy.matrix);
  });
  dTrunkInst.instanceMatrix.needsUpdate = true;
  dFolInst.instanceMatrix.needsUpdate = true;
  dSnowInst.instanceMatrix.needsUpdate = true;
  group.add(dTrunkInst, dFolInst, dSnowInst);
  resources.push(dTrunkGeo, dTrunkMat, dFolGeo, dFolMat, dSnowGeo, dSnowMat);

  // 4. Distant Misty Town Pavilion Silhouettes (InstancedMesh)
  const pavCoords: Array<{ x: number; z: number; ry: number; s: number }> = isTamLo
    ? [
        { x: -102, z: -55, ry: 0.2, s: 1.3 },
        { x: 102, z: 55, ry: -0.2, s: 1.3 },
        { x: -102, z: 45, ry: 0.4, s: 1.25 },
        { x: 102, z: -45, ry: -0.4, s: 1.25 },
      ]
    : isTlc
    ? [
        { x: -74, z: -26, ry: 0.25, s: 1.2 },
        { x: -76, z: 0, ry: Math.PI / 2, s: 1.15 },
        { x: -74, z: 24, ry: -0.2, s: 1.2 },
        { x: 74, z: -26, ry: -0.22, s: 1.2 },
        { x: 76, z: 4, ry: -Math.PI / 2, s: 1.15 },
        { x: 74, z: 26, ry: 0.3, s: 1.2 },
        { x: -28, z: -42, ry: 0.1, s: 1.25 },
        { x: 28, z: -43, ry: -0.1, s: 1.25 },
        { x: -56, z: -40, ry: 0.4, s: 1.3 },
        { x: 56, z: -38, ry: -0.4, s: 1.3 },
        { x: -58, z: 36, ry: 0.5, s: 1.25 },
        { x: 58, z: 38, ry: -0.5, s: 1.25 },
        { x: -28, z: 40, ry: -0.15, s: 1.2 },
        { x: 28, z: 42, ry: 0.15, s: 1.2 },
      ]
    : [
        { x: -34, z: -26, ry: 0.25, s: 1.05 },
        { x: -38, z: -8, ry: Math.PI / 2, s: 0.95 },
        { x: -35, z: 16, ry: -0.2, s: 1.05 },
        { x: 34, z: -25, ry: -0.22, s: 1.05 },
        { x: 38, z: 4, ry: -Math.PI / 2, s: 1.0 },
        { x: 35, z: 22, ry: 0.3, s: 1.05 },
        { x: -24, z: -42, ry: 0.1, s: 1.2 },
        { x: 24, z: -43, ry: -0.1, s: 1.18 },
        { x: -48, z: -38, ry: 0.4, s: 1.25 },
        { x: 48, z: -36, ry: -0.4, s: 1.25 },
        { x: -50, z: 32, ry: 0.5, s: 1.15 },
        { x: 50, z: 34, ry: -0.5, s: 1.15 },
        { x: -26, z: 40, ry: -0.15, s: 1.1 },
        { x: 26, z: 42, ry: 0.15, s: 1.1 },
      ];

  const pavMainBox = createBeveledBoxGeometry(6.4, 3.1, 4.5, 0.05, 1);
  applyBoxSideUVs(pavMainBox, 3.0, true);
  transformGeometry(pavMainBox, { y: 1.55 });
  const pavBasePlinth = createBeveledBoxGeometry(7.2, 0.55, 5.2, 0.04, 1);
  applyBoxSideUVs(pavBasePlinth, 2.0, false);
  transformGeometry(pavBasePlinth, { y: 0.275 });
  const pavBodyGeo = mergeNormalized([pavMainBox, pavBasePlinth]);
  pavMainBox.dispose();
  pavBasePlinth.dispose();

  // Dark wood eave band + corner trim posts so distant pavilions read as real buildings
  const trimParts: THREE.BufferGeometry[] = [];
  const eaveBand = createBeveledBoxGeometry(6.8, 0.32, 4.9, 0.03, 1);
  transformGeometry(eaveBand, { y: 3.18 });
  trimParts.push(eaveBand);
  for (const [cx, cz] of [
    [-3.15, -2.2],
    [3.15, -2.2],
    [-3.15, 2.2],
    [3.15, 2.2],
  ] as Array<[number, number]>) {
    const post = new THREE.CylinderGeometry(0.14, 0.16, 2.9, 8);
    transformGeometry(post, { x: cx, y: 1.65, z: cz });
    trimParts.push(post);
  }
  const pavTrimGeo = mergeNormalized(trimParts);
  for (const g of trimParts) g.dispose();

  const pavRoofParts = createCurvedHipRoofParts({
    width: 8.8,
    depth: 6.6,
    height: 1.95,
    eaveLift: 0.68,
    cornerFlare: 0.42,
    thickness: 0.15,
    includeSnow: false,
    includeRidges: true,
    segAlong: 8,
    segSlope: 5,
  });
  transformGeometry(pavRoofParts.roofGeo, { y: 3.32 });
  transformGeometry(pavRoofParts.ridgeGeo, { y: 3.32 });
  pavRoofParts.fasciaGeo.dispose();

  const pavBodyMat = createSurfaceMaterial('plaster', { color: 0xf4eee4, rimStrength: 0, specularStrength: 0 });
  const pavTrimMat = createSurfaceMaterial('wood', { color: PALETTE.woodDark, rimStrength: 0, specularStrength: 0 });
  const pavRoofMat = createSurfaceMaterial('roofTile', { color: 0xf0e4e0, rimStrength: 0.08 });
  const pavRidgeMat = createSurfaceMaterial('roofTile', { color: PALETTE.roofTileDark, normalScale: 0.5, rimStrength: 0.06 });

  const pCount = pavCoords.length;
  const pavBodyInst = new THREE.InstancedMesh(pavBodyGeo, pavBodyMat, pCount);
  const pavTrimInst = new THREE.InstancedMesh(pavTrimGeo, pavTrimMat, pCount);
  const pavRoofInst = new THREE.InstancedMesh(pavRoofParts.roofGeo, pavRoofMat, pCount);
  const pavRidgeInst = new THREE.InstancedMesh(pavRoofParts.ridgeGeo, pavRidgeMat, pCount);
  pavBodyInst.name = 'outer-pavilions-walls';
  pavTrimInst.name = 'outer-pavilions-trim';
  pavRoofInst.name = 'outer-pavilions-roofs';
  pavRidgeInst.name = 'outer-pavilions-ridges';

  pavCoords.forEach((pc, i) => {
    const y = outerHillHeight(pc.x, pc.z, mode) - 0.25;
    dummy.position.set(pc.x, y, pc.z);
    dummy.rotation.set(0, pc.ry, 0);
    dummy.scale.setScalar(pc.s);
    dummy.updateMatrix();
    pavBodyInst.setMatrixAt(i, dummy.matrix);
    pavTrimInst.setMatrixAt(i, dummy.matrix);
    pavRoofInst.setMatrixAt(i, dummy.matrix);
    pavRidgeInst.setMatrixAt(i, dummy.matrix);
  });
  pavBodyInst.instanceMatrix.needsUpdate = true;
  pavTrimInst.instanceMatrix.needsUpdate = true;
  pavRoofInst.instanceMatrix.needsUpdate = true;
  pavRidgeInst.instanceMatrix.needsUpdate = true;
  group.add(pavBodyInst, pavTrimInst, pavRoofInst, pavRidgeInst);

  resources.push(
    pavBodyGeo,
    pavBodyMat,
    pavTrimGeo,
    pavTrimMat,
    pavRoofParts.roofGeo,
    pavRoofMat,
    pavRoofParts.ridgeGeo,
    pavRidgeMat
  );

  return {
    group,
    dispose(): void {
      for (const r of resources) {
        r.dispose();
      }
    },
  };
}
