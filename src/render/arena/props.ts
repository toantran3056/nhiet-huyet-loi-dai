import * as THREE from 'three';
import { ARENA_PROP_POSITIONS } from '../../sim/config';
import { PALETTE } from '../palette';
import {
  ArenaTextureSet,
  SurfaceToonShaderUniforms,
  createOutlineMesh,
  createSurfaceMaterial,
  patchSurfaceToonShader,
} from '../materials';
import {
  applyBoxSideUVs,
  applyVertexAO,
  createBeveledBoxGeometry,
  mergeNormalized,
  transformGeometry,
} from './geometryUtils';

export interface ArenaPropsHandle {
  group: THREE.Group;
  update(elapsedSeconds: number): void;
  dispose(): void;
}

/**
 * Creates a soft scalloped bell-shaped foliage cushion or snow cap via LatheGeometry.
 */
function createSoftPineCushion(
  radius: number,
  height: number,
  isSnowCap: boolean
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  if (!isSnowCap) {
    pts.push(new THREE.Vector2(0.02, 0.05));
    pts.push(new THREE.Vector2(radius * 0.65, 0.0));
    pts.push(new THREE.Vector2(radius * 0.98, height * 0.14));
    pts.push(new THREE.Vector2(radius * 0.94, height * 0.34));
    pts.push(new THREE.Vector2(radius * 0.62, height * 0.68));
    pts.push(new THREE.Vector2(radius * 0.24, height * 0.92));
    pts.push(new THREE.Vector2(0.001, height));
  } else {
    pts.push(new THREE.Vector2(radius * 0.68, height * 0.48));
    pts.push(new THREE.Vector2(radius * 0.76, height * 0.56));
    pts.push(new THREE.Vector2(radius * 0.58, height * 0.80));
    pts.push(new THREE.Vector2(radius * 0.28, height * 0.98));
    pts.push(new THREE.Vector2(0.001, height * 1.07));
  }

  const geo = new THREE.LatheGeometry(pts, 20);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.05) {
      const angle = Math.atan2(z, x);
      const lobe = 1 + 0.075 * Math.sin(angle * 7 + radius * 2.1);
      const drip = isSnowCap ? -0.045 * Math.sin(angle * 7 + radius * 2.1) * (1 - y / height) : 0;
      pos.setX(i, x * lobe);
      pos.setZ(i, z * lobe);
      pos.setY(i, y + drip);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an ornate openwork patterned bronze brazier lid collar (nắp chậu đồng có hoa văn)
 * resting at local y=0.96..1.25 with open center for the rising flames.
 */
function createOrnateBrazierLidGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Seated scalloped outer rim band
  const rimCollar = new THREE.CylinderGeometry(0.78, 0.83, 0.08, 18);
  transformGeometry(rimCollar, { y: 0.99 });
  parts.push(rimCollar);

  // Inner ring cutout visual frame (raised torus seated on rim)
  const lowerBeadRing = new THREE.TorusGeometry(0.75, 0.036, 8, 24);
  transformGeometry(lowerBeadRing, { y: 1.02, rx: Math.PI / 2 });
  parts.push(lowerBeadRing);

  // Upper pierced crown halo ring framing the flames
  const upperCrownRing = new THREE.TorusGeometry(0.45, 0.035, 8, 24);
  transformGeometry(upperCrownRing, { y: 1.24, rx: Math.PI / 2 });
  parts.push(upperCrownRing);

  // 8 curved lotus ribs + carved stud bosses arching from outer rim up to crown ring
  const ribCount = 8;
  for (let i = 0; i < ribCount; i++) {
    const ang = (i / ribCount) * Math.PI * 2;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cos * 0.75, 1.01, sin * 0.75),
      new THREE.Vector3(cos * 0.68, 1.16, sin * 0.68),
      new THREE.Vector3(cos * 0.45, 1.24, sin * 0.45),
    ]);
    parts.push(new THREE.TubeGeometry(curve, 8, 0.032, 7, false));

    // Lotus tip finial & outer rim boss
    const stud = new THREE.SphereGeometry(0.044, 8, 6);
    transformGeometry(stud, { x: cos * 0.81, y: 1.01, z: sin * 0.81 });
    const crestOrb = new THREE.SphereGeometry(0.046, 8, 6);
    transformGeometry(crestOrb, { x: cos * 0.45, y: 1.29, z: sin * 0.45 });
    parts.push(stud, crestOrb);

    // Interlacing fretwork cross-strut between adjacent ribs
    const midAng = ang + Math.PI / ribCount;
    const strut = new THREE.CylinderGeometry(0.022, 0.022, 0.36, 6);
    transformGeometry(strut, {
      x: Math.cos(midAng) * 0.61,
      y: 1.15,
      z: Math.sin(midAng) * 0.61,
      ry: -midAng,
      rx: Math.PI / 2,
    });
    parts.push(strut);
  }

  const lidGeo = mergeNormalized(parts);
  for (const g of parts) g.dispose();
  applyVertexAO(lidGeo, (_x, y) => (y < 1.02 ? 0.82 : 1.0));
  return lidGeo;
}

/**
 * Builds the hero Snow-Covered Pine Tree at (0, 0, -17.2),
 * engraved bronze fire braziers + instanced patterned lids,
 * fluttering silk banners, and instanced swaying lanterns.
 */
export function createArenaProps(textures: ArenaTextureSet): ArenaPropsHandle {
  const group = new THREE.Group();
  group.name = 'arena-props';

  const resources: Array<{ dispose(): void }> = [];
  const timeUniforms: Array<{ value: number }> = [];

  // =========================================================================
  // 1. LARGE SNOW-COVERED PINE TREE (Tâm phía bắc: 0, 0, -17.2)
  // =========================================================================
  const pineX = ARENA_PROP_POSITIONS.pine.x;
  const pineZ = ARENA_PROP_POSITIONS.pine.z;
  const pineGroup = new THREE.Group();
  pineGroup.position.set(pineX, 0, pineZ);
  pineGroup.name = 'north-pine-tree';
  group.add(pineGroup);

  const planterWall = new THREE.CylinderGeometry(1.78, 1.92, 0.44, 8);
  transformGeometry(planterWall, { y: 0.22 });
  const planterRim = new THREE.CylinderGeometry(1.88, 1.88, 0.12, 8);
  transformGeometry(planterRim, { y: 0.46 });
  const planterGeo = mergeNormalized([planterWall, planterRim]);
  planterWall.dispose();
  planterRim.dispose();
  applyVertexAO(planterGeo, (_x, y) => (y < 0.08 ? 0.72 : y > 0.38 && y < 0.43 ? 0.86 : 1.0));

  const planterMat = createSurfaceMaterial('stone', {
    color: PALETTE.stoneLight,
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    aoMap: textures.carvedStone.aoMap,
    vertexColors: true,
    rimStrength: 0.18,
  });
  const planterMesh = new THREE.Mesh(planterGeo, planterMat);
  planterMesh.castShadow = true;
  planterMesh.receiveShadow = true;
  pineGroup.add(planterMesh);
  const planterOutline = createOutlineMesh(planterMesh, { thickness: 0.010 });
  pineGroup.add(planterOutline);
  resources.push(
    planterGeo,
    planterMat,
    planterOutline.geometry,
    planterOutline.material as THREE.Material
  );

  const planterSnowGeo = new THREE.SphereGeometry(1.58, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.45);
  transformGeometry(planterSnowGeo, { y: 0.34, sy: 0.25 });

  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.3, 0),
    new THREE.Vector3(-0.22, 1.35, 0.18),
    new THREE.Vector3(0.18, 2.55, -0.12),
    new THREE.Vector3(-0.08, 3.85, 0.08),
    new THREE.Vector3(0.05, 5.25, -0.05),
  ]);
  trunkParts.push(new THREE.TubeGeometry(mainTrunkCurve, 18, 0.32, 10, false));
  const rootBase = new THREE.CylinderGeometry(0.32, 0.56, 0.9, 10);
  transformGeometry(rootBase, { y: 0.65 });
  trunkParts.push(rootBase);

  const boughCurves: THREE.CatmullRomCurve3[] = [
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.1, 2.1, 0.05),
      new THREE.Vector3(-1.05, 2.45, 0.55),
      new THREE.Vector3(-1.85, 2.62, 0.72),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.1, 2.45, -0.05),
      new THREE.Vector3(1.15, 2.75, 0.48),
      new THREE.Vector3(1.92, 2.95, 0.62),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.08, 2.95, -0.1),
      new THREE.Vector3(0.95, 3.35, -0.95),
      new THREE.Vector3(1.55, 3.6, -1.25),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.06, 3.35, 0.05),
      new THREE.Vector3(-1.05, 3.75, -0.75),
      new THREE.Vector3(-1.62, 3.95, -0.95),
    ]),
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.02, 4.15, 0.04),
      new THREE.Vector3(0.25, 4.55, 0.95),
      new THREE.Vector3(0.45, 4.78, 1.38),
    ]),
  ];
  for (const bc of boughCurves) {
    trunkParts.push(new THREE.TubeGeometry(bc, 10, 0.14, 8, false));
  }

  const trunkGeo = mergeNormalized(trunkParts);
  for (const g of trunkParts) g.dispose();
  const trunkMat = createSurfaceMaterial('wood', {
    color: 0xd6c4b8,
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    aoMap: textures.wood.aoMap,
    specularStrength: 0.08,
    rimStrength: 0.16,
  });
  const trunkMesh = new THREE.Mesh(trunkGeo, trunkMat);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  pineGroup.add(trunkMesh);
  const trunkOutline = createOutlineMesh(trunkMesh, { thickness: 0.010 });
  pineGroup.add(trunkOutline);
  resources.push(
    trunkGeo,
    trunkMat,
    trunkOutline.geometry,
    trunkOutline.material as THREE.Material
  );

  const canopySpecs: Array<{
    x: number;
    y: number;
    z: number;
    r: number;
    h: number;
    color: number;
  }> = [
    { x: -1.85, y: 2.48, z: 0.72, r: 1.58, h: 1.32, color: PALETTE.pineDark },
    { x: 1.92, y: 2.78, z: 0.62, r: 1.52, h: 1.28, color: PALETTE.pineDark },
    { x: 1.55, y: 3.42, z: -1.25, r: 1.42, h: 1.22, color: PALETTE.pineMid },
    { x: -1.62, y: 3.76, z: -0.95, r: 1.38, h: 1.22, color: PALETTE.pineMid },
    { x: 0.45, y: 4.48, z: 1.38, r: 1.28, h: 1.15, color: PALETTE.pineMid },
    { x: -0.25, y: 4.10, z: -0.1, r: 1.78, h: 1.48, color: PALETTE.pineMid },
    { x: 0.12, y: 4.98, z: 0.05, r: 1.48, h: 1.42, color: PALETTE.pineLight },
    { x: 0.05, y: 5.82, z: -0.04, r: 1.05, h: 1.35, color: PALETTE.pineLight },
  ];

  const pineFoliageDark: THREE.BufferGeometry[] = [];
  const pineFoliageLight: THREE.BufferGeometry[] = [];
  const pineSnowGeos: THREE.BufferGeometry[] = [planterSnowGeo];

  for (const spec of canopySpecs) {
    const fol = createSoftPineCushion(spec.r, spec.h, false);
    transformGeometry(fol, { x: spec.x, y: spec.y, z: spec.z });
    if (spec.color === PALETTE.pineDark) {
      pineFoliageDark.push(fol);
    } else {
      pineFoliageLight.push(fol);
    }

    const cap = createSoftPineCushion(spec.r, spec.h, true);
    transformGeometry(cap, { x: spec.x, y: spec.y, z: spec.z });
    pineSnowGeos.push(cap);
  }

  const folDarkGeo = mergeNormalized(pineFoliageDark);
  const folLightGeo = mergeNormalized(pineFoliageLight);
  const pineSnowGeo = mergeNormalized(pineSnowGeos);
  for (const g of pineFoliageDark) g.dispose();
  for (const g of pineFoliageLight) g.dispose();
  for (const g of pineSnowGeos) g.dispose();

  const folDarkMat = createSurfaceMaterial('pine', {
    color: 0xb6d9c6,
    map: textures.pine.map,
    normalMap: textures.pine.normalMap,
    rimStrength: 0.2,
  });
  const folLightMat = createSurfaceMaterial('pine', {
    color: 0xeaf7ef,
    map: textures.pine.map,
    normalMap: textures.pine.normalMap,
    rimStrength: 0.24,
  });
  const pineSnowMat = createSurfaceMaterial('snow', {
    map: textures.snow.map,
    normalMap: textures.snow.normalMap,
    rimStrength: 0.16,
  });

  const folDarkMesh = new THREE.Mesh(folDarkGeo, folDarkMat);
  folDarkMesh.castShadow = true;
  folDarkMesh.receiveShadow = true;
  const folLightMesh = new THREE.Mesh(folLightGeo, folLightMat);
  folLightMesh.castShadow = true;
  folLightMesh.receiveShadow = true;
  const pineSnowMesh = new THREE.Mesh(pineSnowGeo, pineSnowMat);
  pineSnowMesh.receiveShadow = true;

  pineGroup.add(folDarkMesh, folLightMesh, pineSnowMesh);
  resources.push(
    folDarkGeo,
    folDarkMat,
    folLightGeo,
    folLightMat,
    pineSnowGeo,
    pineSnowMat
  );

  // Hanging swaying Red Silk Ribbons
  const ribbonTime = { value: 0 };
  timeUniforms.push(ribbonTime);

  const ribbonBaseGeo = new THREE.PlaneGeometry(0.14, 1.35, 2, 10);
  ribbonBaseGeo.translate(0, -0.675, 0);

  const ribbonMat = createSurfaceMaterial('cloth', {
    color: PALETTE.crimsonSilk,
    emissive: PALETTE.crimsonDeep,
    emissiveIntensity: 0.18,
    side: THREE.DoubleSide,
    rimStrength: 0.28,
  });
  ribbonMat.customProgramCacheKey = () => 'hkgh-silk-ribbon-v2';
  ribbonMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, ribbonMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.uniforms.uTime = ribbonTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aPhase;
uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float drop = clamp(-position.y / 1.35, 0.0, 1.0);
float wave1 = sin(uTime * 2.5 - drop * 4.5 + aPhase) * 0.16 * drop;
float wave2 = cos(uTime * 1.7 - drop * 3.1 + aPhase * 1.4) * 0.08 * drop;
transformed.x += wave1;
transformed.z += wave2;`
      );
  };

  const ribbonAnchors: Array<[number, number, number, number]> = [
    [-2.45, 2.52, 0.95, 0.2],
    [-1.45, 2.48, 1.25, 1.1],
    [-2.05, 2.55, 0.12, 2.3],
    [2.42, 2.82, 0.85, 0.7],
    [1.65, 2.80, 1.15, 1.9],
    [1.95, 3.45, -1.55, 2.8],
    [-1.85, 3.80, -1.18, 3.4],
    [0.95, 4.55, 1.75, 4.1],
    [-0.15, 4.55, 1.85, 4.9],
    [0.75, 5.02, -0.65, 5.6],
  ];
  const ribbonPhases = new Float32Array(ribbonAnchors.length);
  ribbonAnchors.forEach((a, i) => {
    ribbonPhases[i] = a[3];
  });
  ribbonBaseGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ribbonPhases, 1));

  const ribbonInst = new THREE.InstancedMesh(ribbonBaseGeo, ribbonMat, ribbonAnchors.length);
  ribbonInst.name = 'pine-silk-ribbons';
  const rDummy = new THREE.Object3D();
  ribbonAnchors.forEach((a, i) => {
    rDummy.position.set(a[0], a[1], a[2]);
    rDummy.rotation.set(0, a[3], 0);
    rDummy.updateMatrix();
    ribbonInst.setMatrixAt(i, rDummy.matrix);
  });
  ribbonInst.instanceMatrix.needsUpdate = true;
  pineGroup.add(ribbonInst);
  resources.push(ribbonBaseGeo, ribbonMat);

  // =========================================================================
  // 2. BRONZE FIRE BRAZIERS + ORNATE PATTERNED LIDS (InstancedMesh)
  // =========================================================================
  const brazierCoords: Array<[number, number]> = ARENA_PROP_POSITIONS.braziers.map((b) => [
    b.x,
    b.z,
  ]);

  const brazierParts: THREE.BufferGeometry[] = [];
  const cauldronProfile = [
    new THREE.Vector2(0.01, 0.25),
    new THREE.Vector2(0.32, 0.28),
    new THREE.Vector2(0.58, 0.45),
    new THREE.Vector2(0.68, 0.72),
    new THREE.Vector2(0.76, 0.86),
    new THREE.Vector2(0.84, 0.90),
    new THREE.Vector2(0.84, 0.98),
    new THREE.Vector2(0.64, 0.98),
    new THREE.Vector2(0.54, 0.74),
    new THREE.Vector2(0.01, 0.62),
  ];
  brazierParts.push(new THREE.LatheGeometry(cauldronProfile, 22));
  for (let l = 0; l < 3; l++) {
    const a = (l / 3) * Math.PI * 2;
    const leg = new THREE.CylinderGeometry(0.07, 0.09, 0.42, 8);
    transformGeometry(leg, {
      x: Math.cos(a) * 0.42,
      y: 0.21,
      z: Math.sin(a) * 0.42,
    });
    brazierParts.push(leg);
  }
  const brazierBronzeGeo = mergeNormalized(brazierParts);
  for (const g of brazierParts) g.dispose();

  const brazierLidGeo = createOrnateBrazierLidGeometry();

  const brazierBaseGeo = new THREE.CylinderGeometry(0.68, 0.78, 0.14, 12);
  transformGeometry(brazierBaseGeo, { y: 0.07 });
  applyVertexAO(brazierBaseGeo, (_x, y) => (y < 0.03 ? 0.72 : 0.98));

  const emberBedGeo = new THREE.SphereGeometry(0.52, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  transformGeometry(emberBedGeo, { y: 0.76, sy: 0.35 });

  const bronzeMat = createSurfaceMaterial('bronze', {
    map: textures.bronze.map,
    normalMap: textures.bronze.normalMap,
    aoMap: textures.bronze.aoMap,
  });
  const brazierBaseMat = createSurfaceMaterial('stone', {
    color: PALETTE.stoneDark,
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    aoMap: textures.carvedStone.aoMap,
    vertexColors: true,
    rimStrength: 0.1,
  });
  const emberMat = createSurfaceMaterial('generic', {
    color: PALETTE.fireMid,
    emissive: PALETTE.fireMid,
    emissiveIntensity: 1.85,
    rimStrength: 0,
    specularStrength: 0,
  });

  const bCount = brazierCoords.length;
  const brazierBronzeInst = new THREE.InstancedMesh(brazierBronzeGeo, bronzeMat, bCount);
  const brazierLidInst = new THREE.InstancedMesh(brazierLidGeo, bronzeMat, bCount);
  const brazierBaseInst = new THREE.InstancedMesh(brazierBaseGeo, brazierBaseMat, bCount);
  const emberInst = new THREE.InstancedMesh(emberBedGeo, emberMat, bCount);

  brazierBronzeInst.name = 'braziers-bronze';
  brazierLidInst.name = 'braziers-ornate-lids';
  brazierBaseInst.name = 'braziers-bases';
  emberInst.name = 'braziers-embers';

  brazierBronzeInst.castShadow = true;
  brazierBronzeInst.receiveShadow = true;
  brazierLidInst.castShadow = true;
  brazierLidInst.receiveShadow = true;
  brazierBaseInst.receiveShadow = true;

  const flameCard1 = new THREE.PlaneGeometry(1.04, 1.54, 4, 8);
  flameCard1.translate(0, 0.72, 0);
  const flameCard2 = flameCard1.clone();
  flameCard2.rotateY(Math.PI / 3);
  const flameCard3 = flameCard1.clone();
  flameCard3.rotateY((2 * Math.PI) / 3);
  const flameClusterGeo = mergeNormalized([flameCard1, flameCard2, flameCard3]);
  flameCard1.dispose();
  flameCard2.dispose();
  flameCard3.dispose();

  const flameTime = { value: 0 };
  timeUniforms.push(flameTime);

  const flamePhases = new Float32Array(bCount);
  const bDummy = new THREE.Object3D();
  brazierCoords.forEach(([bx, bz], i) => {
    flamePhases[i] = i * 1.73;
    bDummy.position.set(bx, 0, bz);
    bDummy.rotation.set(0, i * 0.55, 0);
    bDummy.updateMatrix();
    brazierBronzeInst.setMatrixAt(i, bDummy.matrix);
    brazierLidInst.setMatrixAt(i, bDummy.matrix);
    brazierBaseInst.setMatrixAt(i, bDummy.matrix);
    emberInst.setMatrixAt(i, bDummy.matrix);
  });
  brazierBronzeInst.instanceMatrix.needsUpdate = true;
  brazierLidInst.instanceMatrix.needsUpdate = true;
  brazierBaseInst.instanceMatrix.needsUpdate = true;
  emberInst.instanceMatrix.needsUpdate = true;

  flameClusterGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(flamePhases, 1));

  const flameMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: flameTime,
    },
    vertexShader: /* glsl */ `
attribute float aPhase;
uniform float uTime;
varying vec2 vUv;
varying float vPhase;

void main() {
  vUv = uv;
  vPhase = aPhase;
  vec3 pos = position;
  float h = clamp(uv.y, 0.0, 1.0);
  float sway = sin(uTime * 5.2 + h * 4.5 + aPhase) * 0.10 * h;
  float swayZ = cos(uTime * 4.3 + h * 3.8 + aPhase * 1.7) * 0.07 * h;
  pos.x += sway;
  pos.z += swayZ;
  pos.xz *= mix(1.0, 0.55, h * h);

  vec4 mvPosition = instanceMatrix * vec4(pos, 1.0);
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vPhase;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float cx = abs(vUv.x - 0.5) * 2.0;
  float y = vUv.y;

  float turb = noise(vec2(vUv.x * 4.5 + vPhase, y * 4.0 - uTime * 3.6)) * 0.65
             + noise(vec2(vUv.x * 8.0 - vPhase, y * 7.5 - uTime * 5.5)) * 0.35;

  float widthMask = mix(0.82, 0.08, pow(y, 0.85));
  float shape = smoothstep(widthMask, widthMask * 0.25, cx + (turb - 0.5) * 0.38 * (0.3 + y));
  float bottomFade = smoothstep(0.0, 0.14, y);
  float topFade = smoothstep(1.0, 0.52, y);
  float intensity = shape * bottomFade * topFade * (0.75 + 0.45 * turb);

  if (intensity < 0.03) discard;

  vec3 outerColor = vec3(1.45, 0.30, 0.06);
  vec3 midColor = vec3(2.15, 0.90, 0.18);
  vec3 coreColor = vec3(2.85, 2.35, 1.25);

  vec3 col = mix(outerColor, midColor, smoothstep(0.15, 0.55, intensity));
  col = mix(col, coreColor, smoothstep(0.55, 0.92, intensity) * (1.0 - y * 0.55));

  gl_FragColor = vec4(col * intensity, intensity);
}`,
  });

  const flameInst = new THREE.InstancedMesh(flameClusterGeo, flameMat, bCount);
  flameInst.name = 'brazier-flames';
  flameInst.layers.set(2); // Excluded from NormalPass/SSAO
  brazierCoords.forEach(([bx, bz], i) => {
    bDummy.position.set(bx, 0.80, bz);
    bDummy.rotation.set(0, i * 0.7, 0);
    bDummy.updateMatrix();
    flameInst.setMatrixAt(i, bDummy.matrix);
  });
  flameInst.instanceMatrix.needsUpdate = true;

  const sparkCount = 80;
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkSeed = new Float32Array(sparkCount * 2);
  for (let i = 0; i < sparkCount; i++) {
    const bIdx = i % bCount;
    const coord = brazierCoords[bIdx] ?? [0, 0];
    sparkPos[i * 3] = coord[0];
    sparkPos[i * 3 + 1] = 0.92;
    sparkPos[i * 3 + 2] = coord[1];
    sparkSeed[i * 2] = (i * 0.6180339) % 1;
    sparkSeed[i * 2 + 1] = ((i * 1.3247) % 1) * 6.283;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(sparkSeed, 2));

  const sparkMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: flameTime,
    },
    vertexShader: /* glsl */ `
attribute vec2 aSeed;
uniform float uTime;
varying float vAlpha;

void main() {
  float life = fract(uTime * 0.55 + aSeed.x);
  vec3 pos = position;
  pos.y += life * 1.65;
  pos.x += sin(uTime * 3.0 + aSeed.y + life * 4.0) * 0.22 * life;
  pos.z += cos(uTime * 2.6 + aSeed.y + life * 3.5) * 0.22 * life;

  vAlpha = sin(life * 3.14159) * 0.9;
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = clamp(16.0 / max(1.0, -mvPosition.z), 2.0, 7.0);
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float glow = pow(1.0 - r, 2.0);
  gl_FragColor = vec4(vec3(2.4, 1.45, 0.42) * glow * vAlpha, glow * vAlpha);
}`,
  });
  const sparksPoints = new THREE.Points(sparkGeo, sparkMat);
  sparksPoints.name = 'brazier-sparks';
  sparksPoints.layers.set(2);

  group.add(brazierBronzeInst, brazierLidInst, brazierBaseInst, emberInst, flameInst, sparksPoints);
  resources.push(
    brazierBronzeGeo,
    brazierLidGeo,
    bronzeMat,
    brazierBaseGeo,
    brazierBaseMat,
    emberBedGeo,
    emberMat,
    flameClusterGeo,
    flameMat,
    sparkGeo,
    sparkMat
  );

  // =========================================================================
  // 3. CEREMONIAL FLAGPOLES + VERTEX-SHADER FLUTTERING RED BANNERS
  // =========================================================================
  const flagCoords: Array<{ x: number; y: number; z: number; ry: number }> =
    ARENA_PROP_POSITIONS.flagpoles.map((f) => ({
      x: f.x,
      y: f.y,
      z: f.z,
      ry: f.ry,
    }));

  const poleGeoParts: THREE.BufferGeometry[] = [];
  const poleShaft = new THREE.CylinderGeometry(0.075, 0.095, 5.4, 10);
  transformGeometry(poleShaft, { y: 2.7 });
  const crossArm = new THREE.CylinderGeometry(0.04, 0.04, 1.05, 8);
  transformGeometry(crossArm, { x: 0.45, y: 5.05, rz: Math.PI / 2 });
  poleGeoParts.push(poleShaft, crossArm);
  const poleGeo = mergeNormalized(poleGeoParts);
  poleShaft.dispose();
  crossArm.dispose();

  const poleGoldParts: THREE.BufferGeometry[] = [];
  const spearOrb = new THREE.SphereGeometry(0.11, 10, 8);
  transformGeometry(spearOrb, { y: 5.45 });
  const spearTip = new THREE.ConeGeometry(0.075, 0.34, 8);
  transformGeometry(spearTip, { y: 5.72 });
  const armEnd = new THREE.SphereGeometry(0.065, 8, 6);
  transformGeometry(armEnd, { x: 0.98, y: 5.05 });
  poleGoldParts.push(spearOrb, spearTip, armEnd);
  const poleGoldGeo = mergeNormalized(poleGoldParts);
  spearOrb.dispose();
  spearTip.dispose();
  armEnd.dispose();

  const poleStoneGeo = createBeveledBoxGeometry(0.68, 0.44, 0.68, 0.04, 1);
  applyBoxSideUVs(poleStoneGeo, 1.0, false);
  applyVertexAO(poleStoneGeo, (_x, y) => (y < -0.14 ? 0.72 : 0.98));
  transformGeometry(poleStoneGeo, { y: 0.22 });

  const bSegX = 6;
  const bSegY = 16;
  const bannerGeo = new THREE.PlaneGeometry(0.86, 3.05, bSegX, bSegY);
  const bp = bannerGeo.getAttribute('position');
  for (let i = 0; i < bp.count; i++) {
    const px = bp.getX(i);
    const py = bp.getY(i);
    let nextY = py - 1.525;
    if (nextY < -2.65) {
      const centerDist = 1 - Math.min(1, Math.abs(px) / 0.43);
      nextY += centerDist * 0.38 * ((-2.65 - nextY) / 0.4);
    }
    bp.setX(i, px + 0.52);
    bp.setY(i, nextY);
  }
  bannerGeo.computeVertexNormals();

  const bannerPhases = new Float32Array(flagCoords.length);
  flagCoords.forEach((_, i) => {
    bannerPhases[i] = i * 1.17;
  });
  bannerGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(bannerPhases, 1));

  const bannerTime = { value: 0 };
  timeUniforms.push(bannerTime);

  const bannerMat = createSurfaceMaterial('banner', {
    map: textures.banner.map,
    normalMap: textures.banner.normalMap,
    aoMap: textures.banner.aoMap,
    side: THREE.DoubleSide,
  });
  bannerMat.customProgramCacheKey = () => 'hkgh-banner-wind-v2';
  bannerMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, bannerMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.uniforms.uTime = bannerTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aPhase;
uniform float uTime;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
float dropNorm = clamp(-position.y / 3.05, 0.0, 1.0);
float dWave = cos(uTime * 2.7 - dropNorm * 5.0 + aPhase) * 0.28 * dropNorm;
objectNormal = normalize(vec3(objectNormal.x, objectNormal.y, objectNormal.z + dWave));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float drop = clamp(-position.y / 3.05, 0.0, 1.0);
float waveZ = sin(uTime * 2.7 - drop * 5.0 + aPhase) * 0.22 * pow(drop, 1.15);
float waveX = cos(uTime * 1.9 - drop * 3.4 + aPhase * 0.8) * 0.07 * drop;
transformed.z += waveZ;
transformed.x += waveX;`
      );
  };

  const poleMat = createSurfaceMaterial('crimsonWood', {
    map: textures.crimsonColumn.map,
    normalMap: textures.crimsonColumn.normalMap,
    aoMap: textures.crimsonColumn.aoMap,
  });
  const poleGoldMat = createSurfaceMaterial('gold', {});
  const poleStoneMat = createSurfaceMaterial('stone', {
    color: PALETTE.stoneLight,
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    aoMap: textures.carvedStone.aoMap,
    vertexColors: true,
  });

  const fCount = flagCoords.length;
  const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, fCount);
  const poleGoldInst = new THREE.InstancedMesh(poleGoldGeo, poleGoldMat, fCount);
  const poleStoneInst = new THREE.InstancedMesh(poleStoneGeo, poleStoneMat, fCount);
  const bannerInst = new THREE.InstancedMesh(bannerGeo, bannerMat, fCount);

  poleInst.castShadow = true;
  poleStoneInst.castShadow = true;
  poleStoneInst.receiveShadow = true;
  bannerInst.castShadow = true;
  bannerInst.name = 'flagpole-banners';

  const fDummy = new THREE.Object3D();
  flagCoords.forEach((fc, i) => {
    fDummy.position.set(fc.x, fc.y, fc.z);
    fDummy.rotation.set(0, fc.ry, 0);
    fDummy.updateMatrix();
    poleInst.setMatrixAt(i, fDummy.matrix);
    poleGoldInst.setMatrixAt(i, fDummy.matrix);
    poleStoneInst.setMatrixAt(i, fDummy.matrix);

    fDummy.position.set(fc.x, fc.y + 5.02, fc.z);
    fDummy.updateMatrix();
    bannerInst.setMatrixAt(i, fDummy.matrix);
  });
  poleInst.instanceMatrix.needsUpdate = true;
  poleGoldInst.instanceMatrix.needsUpdate = true;
  poleStoneInst.instanceMatrix.needsUpdate = true;
  bannerInst.instanceMatrix.needsUpdate = true;

  group.add(poleInst, poleGoldInst, poleStoneInst, bannerInst);
  resources.push(
    poleGeo,
    poleMat,
    poleGoldGeo,
    poleGoldMat,
    poleStoneGeo,
    poleStoneMat,
    bannerGeo,
    bannerMat
  );

  // =========================================================================
  // 4. INSTANCED SWAYING LANTERNS (30 lanterns)
  // =========================================================================
  const lanternPositions: Array<{ x: number; y: number; z: number; scale: number }> = [
    { x: pineX - 2.35, y: 2.58, z: pineZ + 0.85, scale: 0.92 },
    { x: pineX + 2.38, y: 2.86, z: pineZ + 0.72, scale: 0.92 },
    { x: pineX + 1.85, y: 3.48, z: pineZ - 1.35, scale: 0.85 },
    { x: pineX - 1.82, y: 3.84, z: pineZ - 1.05, scale: 0.85 },
    { x: pineX + 0.72, y: 4.55, z: pineZ + 1.65, scale: 0.85 },
    { x: pineX - 0.85, y: 4.12, z: pineZ + 0.85, scale: 0.85 },
    { x: -1.45, y: 4.18, z: 20.6, scale: 1.05 },
    { x: 1.45, y: 4.18, z: 20.6, scale: 1.05 },
    { x: -3.55, y: 3.42, z: 20.6, scale: 0.88 },
    { x: 3.55, y: 3.42, z: 20.6, scale: 0.88 },
    { x: -4.95, y: 3.42, z: 20.6, scale: 0.82 },
    { x: 4.95, y: 3.42, z: 20.6, scale: 0.82 },
    { x: -6.8, y: 4.65, z: -22.5, scale: 1.0 },
    { x: -4.2, y: 4.65, z: -22.5, scale: 1.0 },
    { x: -1.8, y: 4.65, z: -22.5, scale: 1.0 },
    { x: 1.8, y: 4.65, z: -22.5, scale: 1.0 },
    { x: 4.2, y: 4.65, z: -22.5, scale: 1.0 },
    { x: 6.8, y: 4.65, z: -22.5, scale: 1.0 },
    { x: -16.85, y: 2.15, z: -8.9, scale: 0.76 },
    { x: -16.85, y: 2.15, z: -6.1, scale: 0.76 },
    { x: -16.85, y: 2.15, z: -1.4, scale: 0.76 },
    { x: -16.85, y: 2.15, z: 1.4, scale: 0.76 },
    { x: -16.85, y: 2.15, z: 6.1, scale: 0.76 },
    { x: -16.85, y: 2.15, z: 8.9, scale: 0.76 },
    { x: 16.85, y: 2.15, z: -8.9, scale: 0.76 },
    { x: 16.85, y: 2.15, z: -6.1, scale: 0.76 },
    { x: 16.85, y: 2.15, z: -1.4, scale: 0.76 },
    { x: 16.85, y: 2.15, z: 1.4, scale: 0.76 },
    { x: 16.85, y: 2.15, z: 6.1, scale: 0.76 },
    { x: 16.85, y: 2.15, z: 8.9, scale: 0.76 },
  ];

  const lanternBodyGeo = new THREE.SphereGeometry(0.24, 14, 12);
  transformGeometry(lanternBodyGeo, { y: -0.42, sx: 1.0, sy: 1.15, sz: 1.0 });

  const hwParts: THREE.BufferGeometry[] = [];
  const cord = new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6);
  transformGeometry(cord, { y: -0.11 });
  const topCap = new THREE.CylinderGeometry(0.11, 0.15, 0.06, 12);
  transformGeometry(topCap, { y: -0.17 });
  const botCap = new THREE.CylinderGeometry(0.14, 0.10, 0.06, 12);
  transformGeometry(botCap, { y: -0.68 });
  const tassel = new THREE.ConeGeometry(0.045, 0.24, 8);
  transformGeometry(tassel, { y: -0.82 });
  hwParts.push(cord, topCap, botCap, tassel);
  const lanternHwGeo = mergeNormalized(hwParts);
  for (const g of hwParts) g.dispose();

  const lCount = lanternPositions.length;
  const lPhases = new Float32Array(lCount);
  for (let i = 0; i < lCount; i++) {
    lPhases[i] = i * 0.87;
  }
  lanternBodyGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(lPhases, 1));
  lanternHwGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(lPhases, 1));

  const lanternTime = { value: 0 };
  timeUniforms.push(lanternTime);

  const attachPendulumSway = (mat: THREE.MeshToonMaterial, key: string) => {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      patchSurfaceToonShader(shader, mat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
      shader.uniforms.uTime = lanternTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float aPhase;
uniform float uTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float angZ = sin(uTime * 1.9 + aPhase) * 0.095;
float angX = cos(uTime * 1.45 + aPhase * 1.3) * 0.055;
float cz = cos(angZ); float sz = sin(angZ);
float cx = cos(angX); float sx = sin(angX);
vec3 p1 = vec3(transformed.x * cz - transformed.y * sz, transformed.x * sz + transformed.y * cz, transformed.z);
transformed = vec3(p1.x, p1.y * cx - p1.z * sx, p1.y * sx + p1.z * cx);`
        );
    };
  };

  const lanternBodyMat = createSurfaceMaterial('lantern', {
    map: textures.lantern.map,
    normalMap: textures.lantern.normalMap,
    emissive: PALETTE.lanternGlow,
    emissiveMap: textures.lantern.map,
    emissiveIntensity: 1.55,
  });
  attachPendulumSway(lanternBodyMat, 'hkgh-lantern-body-sway-v2');

  const lanternHwMat = createSurfaceMaterial('gold', {});
  attachPendulumSway(lanternHwMat, 'hkgh-lantern-hw-sway-v2');

  const lanternBodyInst = new THREE.InstancedMesh(lanternBodyGeo, lanternBodyMat, lCount);
  const lanternHwInst = new THREE.InstancedMesh(lanternHwGeo, lanternHwMat, lCount);
  lanternBodyInst.name = 'swaying-lanterns-glow';
  lanternHwInst.name = 'swaying-lanterns-caps';

  const lDummy = new THREE.Object3D();
  lanternPositions.forEach((lp, i) => {
    lDummy.position.set(lp.x, lp.y, lp.z);
    lDummy.rotation.set(0, 0, 0);
    lDummy.scale.setScalar(lp.scale);
    lDummy.updateMatrix();
    lanternBodyInst.setMatrixAt(i, lDummy.matrix);
    lanternHwInst.setMatrixAt(i, lDummy.matrix);
  });
  lanternBodyInst.instanceMatrix.needsUpdate = true;
  lanternHwInst.instanceMatrix.needsUpdate = true;

  group.add(lanternBodyInst, lanternHwInst);
  resources.push(lanternBodyGeo, lanternBodyMat, lanternHwGeo, lanternHwMat);

  return {
    group,
    update(elapsedSeconds: number): void {
      for (const u of timeUniforms) {
        u.value = elapsedSeconds;
      }
    },
    dispose(): void {
      for (const r of resources) {
        r.dispose();
      }
    },
  };
}
