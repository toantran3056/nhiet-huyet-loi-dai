import * as THREE from 'three';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_FOUNTAINS,
  TAM_LO_HOMES,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_LANE_WIDTH,
  TAM_LO_OBSTACLES,
} from '../../sim/tamLo/mapConfig';
import {
  type ArenaTextureSet,
  type SurfaceToonShaderUniforms,
  createSurfaceMaterial,
  patchSurfaceToonShader,
} from '../materials';
import { mergeNormalized, transformGeometry } from './geometryUtils';

export interface TamLoArenaHandle {
  readonly group: THREE.Group;
  update(elapsedSeconds: number): void;
  dispose(): void;
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Xây dựng mặt đất 160x160m (rừng cỏ tối, 3 làn đường đất nện ~12m, nền đá + vòng sáng nhà/suối 2 đội)
 * và 34 cụm vật cản cây/đá instanced khớp bán kính sim.
 */
export function createTamLoArena(
  textures: ArenaTextureSet,
  _sunDirection: THREE.Vector3
): TamLoArenaHandle {
  const group = new THREE.Group();
  group.name = 'tam-lo-arena';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // 1. Mặt đất 160x160m với shader tô 3 làn đường đất nện + rừng cỏ + nền đá nhà chính
  const arenaSize = TAM_LO_ARENA_HALF_SIZE * 2;
  const groundGeo = new THREE.PlaneGeometry(arenaSize, arenaSize, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  const uv = groundGeo.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * 16, uv.getY(i) * 16);
  }
  uv.needsUpdate = true;

  const groundMat = createSurfaceMaterial('courtyard', {
    map: textures.snow.map,
    normalMap: textures.snow.normalMap,
    aoMap: textures.snow.aoMap,
    color: 0xffffff,
    repeat: [16, 16],
    rimStrength: 0,
    specularStrength: 0.04,
  });

  const topPts = TAM_LO_LANE_POLYLINES.top;
  const midPts = TAM_LO_LANE_POLYLINES.mid;
  const botPts = TAM_LO_LANE_POLYLINES.bot;
  const halfLane = (TAM_LO_LANE_WIDTH * 0.5).toFixed(2);

  groundMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, groundMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTamLoXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTamLoXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec2 vTamLoXZ;
float tlSegDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-5, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  vec2 p = vTamLoXZ;
  float dLane = 999.0;
  dLane = min(dLane, tlSegDist(p, vec2(${topPts[0]!.x.toFixed(1)}, ${topPts[0]!.z.toFixed(1)}), vec2(${topPts[1]!.x.toFixed(1)}, ${topPts[1]!.z.toFixed(1)})));
  dLane = min(dLane, tlSegDist(p, vec2(${topPts[1]!.x.toFixed(1)}, ${topPts[1]!.z.toFixed(1)}), vec2(${topPts[2]!.x.toFixed(1)}, ${topPts[2]!.z.toFixed(1)})));
  dLane = min(dLane, tlSegDist(p, vec2(${midPts[0]!.x.toFixed(1)}, ${midPts[0]!.z.toFixed(1)}), vec2(${midPts[1]!.x.toFixed(1)}, ${midPts[1]!.z.toFixed(1)})));
  dLane = min(dLane, tlSegDist(p, vec2(${botPts[0]!.x.toFixed(1)}, ${botPts[0]!.z.toFixed(1)}), vec2(${botPts[1]!.x.toFixed(1)}, ${botPts[1]!.z.toFixed(1)})));
  dLane = min(dLane, tlSegDist(p, vec2(${botPts[1]!.x.toFixed(1)}, ${botPts[1]!.z.toFixed(1)}), vec2(${botPts[2]!.x.toFixed(1)}, ${botPts[2]!.z.toFixed(1)})));

  float texGrain = dot(diffuseColor.rgb, vec3(0.333));
  float roadMask = 1.0 - smoothstep(${halfLane} - 0.75, ${halfLane} + 0.85, dLane);
  float edgeMask = (1.0 - smoothstep(${halfLane} + 0.1, ${halfLane} + 1.5, dLane)) * (1.0 - roadMask * 0.7);
  float roadTrack = 1.0 - smoothstep(0.0, 1.6, abs(dLane - 2.1));

  // Rừng cỏ tối giàu tương phản với đường đất nện vàng nâu ấm
  vec3 grassBase = mix(vec3(0.085, 0.175, 0.092), vec3(0.145, 0.255, 0.132), clamp(texGrain * 1.15, 0.0, 1.0));
  vec3 dirtBase = mix(vec3(0.41, 0.31, 0.19), vec3(0.55, 0.43, 0.27), clamp(texGrain * 1.1, 0.0, 1.0));
  dirtBase = mix(dirtBase, dirtBase * 0.90, roadTrack * 0.45);
  vec3 shoulderCol = vec3(0.24, 0.23, 0.15);

  vec3 groundCol = mix(grassBase, shoulderCol, edgeMask * 0.65);
  groundCol = mix(groundCol, dirtBase, roadMask);

  // Sân lát đá ở hai góc nhà chính
  float dBlueBase = length(p - vec2(-67.0, -67.0));
  float dRedBase = length(p - vec2(67.0, 67.0));
  float bluePlaza = 1.0 - smoothstep(14.5, 17.5, dBlueBase);
  float redPlaza = 1.0 - smoothstep(14.5, 17.5, dRedBase);
  vec3 blueStone = mix(vec3(0.18, 0.24, 0.34), vec3(0.28, 0.36, 0.48), clamp(texGrain * 1.1, 0.0, 1.0));
  vec3 redStone = mix(vec3(0.30, 0.18, 0.20), vec3(0.42, 0.27, 0.28), clamp(texGrain * 1.1, 0.0, 1.0));
  float gridCheck = step(0.06, abs(fract(p.x * 0.45) - 0.5)) * step(0.06, abs(fract(p.y * 0.45) - 0.5));
  blueStone *= mix(0.84, 1.03, gridCheck);
  redStone *= mix(0.84, 1.03, gridCheck);

  groundCol = mix(groundCol, blueStone, bluePlaza);
  groundCol = mix(groundCol, redStone, redPlaza);

  diffuseColor.rgb = groundCol;
}
`
      );
  };
  groundMat.customProgramCacheKey = () => 'tam-lo-ground-v1';

  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.name = 'tam-lo-ground';
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  geometries.push(groundGeo);
  materials.push(groundMat);

  // 2. Nền lát đá suối hồi máu & vòng sáng màu đội ở 2 đầu bản đồ
  const fountainDaisGeo = new THREE.CylinderGeometry(8.1, 8.55, 0.14, 24);
  transformGeometry(fountainDaisGeo, { y: 0.05 });
  const fountainOuterRingGeo = new THREE.RingGeometry(7.25, 8.05, 48);
  fountainOuterRingGeo.rotateX(-Math.PI / 2);
  const fountainInnerRingGeo = new THREE.RingGeometry(3.2, 3.65, 36);
  fountainInnerRingGeo.rotateX(-Math.PI / 2);
  const homeRingGeo = new THREE.RingGeometry(3.5, 4.1, 36);
  homeRingGeo.rotateX(-Math.PI / 2);

  const daisMat = createSurfaceMaterial('courtyard', {
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    aoMap: textures.stone.aoMap,
    color: 0xb7c2cf,
    repeat: [2, 2],
    rimStrength: 0.05,
    specularStrength: 0.06,
  });
  const blueGlowMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const redGlowMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const animatedRings: THREE.MeshBasicMaterial[] = [blueGlowMat, redGlowMat];

  TAM_LO_FOUNTAINS.forEach((f, idx) => {
    const glowMat = idx === 0 ? blueGlowMat : redGlowMat;
    const dais = new THREE.Mesh(fountainDaisGeo, daisMat);
    dais.position.set(f.x, 0, f.z);
    dais.receiveShadow = true;
    const outerRing = new THREE.Mesh(fountainOuterRingGeo, glowMat);
    outerRing.position.set(f.x, 0.135, f.z);
    const innerRing = new THREE.Mesh(fountainInnerRingGeo, glowMat);
    innerRing.position.set(f.x, 0.14, f.z);

    const h = TAM_LO_HOMES[idx]!;
    const homeRing = new THREE.Mesh(homeRingGeo, glowMat);
    homeRing.position.set(h.x, 0.04, h.z);

    group.add(dais, outerRing, innerRing, homeRing);
  });

  geometries.push(fountainDaisGeo, fountainOuterRingGeo, fountainInnerRingGeo, homeRingGeo);
  materials.push(daisMat, blueGlowMat, redGlowMat);

  // 3. Viền đá ranh giới bản đồ 160x160m
  const borderHeight = 1.25;
  const borderThick = 0.8;
  const span = arenaSize + borderThick * 2;
  const edgeN = new THREE.BoxGeometry(span, borderHeight, borderThick);
  transformGeometry(edgeN, { y: borderHeight * 0.5, z: -TAM_LO_ARENA_HALF_SIZE - borderThick * 0.5 });
  const edgeS = new THREE.BoxGeometry(span, borderHeight, borderThick);
  transformGeometry(edgeS, { y: borderHeight * 0.5, z: TAM_LO_ARENA_HALF_SIZE + borderThick * 0.5 });
  const edgeW = new THREE.BoxGeometry(borderThick, borderHeight, arenaSize);
  transformGeometry(edgeW, { x: -TAM_LO_ARENA_HALF_SIZE - borderThick * 0.5, y: borderHeight * 0.5 });
  const edgeE = new THREE.BoxGeometry(borderThick, borderHeight, arenaSize);
  transformGeometry(edgeE, { x: TAM_LO_ARENA_HALF_SIZE + borderThick * 0.5, y: borderHeight * 0.5 });
  const borderGeo = mergeNormalized([edgeN, edgeS, edgeW, edgeE]);
  edgeN.dispose();
  edgeS.dispose();
  edgeW.dispose();
  edgeE.dispose();
  const borderMat = createSurfaceMaterial('stone', {
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    aoMap: textures.carvedStone.aoMap,
    color: 0x6b7280,
    repeat: [8, 1],
    rimStrength: 0.04,
    specularStrength: 0.05,
  });
  const borderMesh = new THREE.Mesh(borderGeo, borderMat);
  borderMesh.name = 'tam-lo-border-wall';
  borderMesh.receiveShadow = true;
  group.add(borderMesh);
  geometries.push(borderGeo);
  materials.push(borderMat);

  // 4. 34 cụm vật cản rừng (InstancedMesh): khối đá chân + viền bán kính thật + các cây thông/cây rừng
  const rng = makeSeededRng(16072026);
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  rockGeo.scale(1, 0.42, 1);
  transformGeometry(rockGeo, { y: 0.36 });
  const rockMat = createSurfaceMaterial('stone', {
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    color: 0x676f78,
    rimStrength: 0.08,
    specularStrength: 0.05,
  });

  const rimGeo = new THREE.RingGeometry(0.94, 1.0, 24);
  rimGeo.rotateX(-Math.PI / 2);
  const rimMat = new THREE.MeshBasicMaterial({
    color: 0x4b5563,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.30, 2.2, 7);
  transformGeometry(trunkGeo, { y: 1.1 });
  const trunkMat = createSurfaceMaterial('wood', {
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    color: 0x5c3d28,
    rimStrength: 0,
    specularStrength: 0,
  });

  const cone1 = new THREE.ConeGeometry(1.45, 2.3, 8);
  transformGeometry(cone1, { y: 2.65 });
  const cone2 = new THREE.ConeGeometry(1.12, 1.9, 8);
  transformGeometry(cone2, { y: 3.85 });
  const cone3 = new THREE.ConeGeometry(0.74, 1.45, 8);
  transformGeometry(cone3, { y: 4.85 });
  const foliageGeo = mergeNormalized([cone1, cone2, cone3]);
  cone1.dispose();
  cone2.dispose();
  cone3.dispose();
  const foliageMat = createSurfaceMaterial('pine', {
    map: textures.pine.map,
    normalMap: textures.pine.normalMap,
    color: 0x2f6b3f,
    normalScale: 0.3,
    rimStrength: 0.06,
    specularStrength: 0,
  });

  const treeTransforms: Array<{ x: number; y: number; z: number; sx: number; sy: number; ry: number }> = [];
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, TAM_LO_OBSTACLES.length);
  rockInst.name = 'tam-lo-obstacle-rocks';
  rockInst.receiveShadow = true;
  const rimInst = new THREE.InstancedMesh(rimGeo, rimMat, TAM_LO_OBSTACLES.length);
  rimInst.name = 'tam-lo-obstacle-rims';

  const dummy = new THREE.Object3D();
  TAM_LO_OBSTACLES.forEach((obs, i) => {
    const ry = rng() * Math.PI * 2;
    dummy.position.set(obs.x, 0, obs.z);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(obs.r * 0.96, 1.0 + (obs.r - 3.2) * 0.25, obs.r * 0.96);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(obs.x, 0.028, obs.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(obs.r, 1, obs.r);
    dummy.updateMatrix();
    rimInst.setMatrixAt(i, dummy.matrix);

    const treeCount = obs.r >= 4.5 ? 5 : 3;
    for (let k = 0; k < treeCount; k += 1) {
      const ang = (k / treeCount) * Math.PI * 2 + rng() * 0.7;
      const dist = obs.r * (0.22 + rng() * 0.42);
      treeTransforms.push({
        x: obs.x + Math.cos(ang) * dist,
        y: 0.25,
        z: obs.z + Math.sin(ang) * dist,
        sx: 0.78 + rng() * 0.45,
        sy: 0.85 + rng() * 0.55,
        ry: rng() * Math.PI * 2,
      });
    }
  });
  rockInst.instanceMatrix.needsUpdate = true;
  rimInst.instanceMatrix.needsUpdate = true;

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeTransforms.length);
  trunkInst.name = 'tam-lo-obstacle-trunks';
  const foliageInst = new THREE.InstancedMesh(foliageGeo, foliageMat, treeTransforms.length);
  foliageInst.name = 'tam-lo-obstacle-foliage';

  treeTransforms.forEach((t, i) => {
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.ry, 0);
    dummy.scale.set(t.sx, t.sy, t.sx);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    foliageInst.setMatrixAt(i, dummy.matrix);
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  foliageInst.instanceMatrix.needsUpdate = true;

  group.add(rockInst, rimInst, trunkInst, foliageInst);
  geometries.push(rockGeo, rimGeo, trunkGeo, foliageGeo);
  materials.push(rockMat, rimMat, trunkMat, foliageMat);

  return {
    group,
    update(elapsedSeconds: number): void {
      const pulse = 0.72 + Math.sin(elapsedSeconds * 3.0) * 0.18;
      for (const m of animatedRings) {
        m.opacity = pulse;
      }
    },
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
