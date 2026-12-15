import * as THREE from 'three';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAINS,
  TAM_LO_HOMES,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_LANE_WIDTH,
  TAM_LO_OBSTACLES,
} from '../../sim/tamLo/mapConfig';
import type { TeamId, World } from '../../sim/types';
import {
  attachTamLoFogToMaterial,
  createTamLoFogController,
  type TamLoFogUniforms,
} from './tamLoFog';
import {
  type ArenaTextureSet,
  type SurfaceToonShaderUniforms,
  createSurfaceMaterial,
  patchSurfaceToonShader,
} from '../materials';
import { mergeNormalized, transformGeometry } from './geometryUtils';

/**
 * Opacity of the bush the local hero stands in (the whole tuft group of that bush is drawn with `bushFadedMat`).
 * To swap in a new bush model later, replace `bushTuftGeo` (or the tuft instances) - this single constant + `setLocalPlayerBush`
 * are the only places that decide how a bush fades.
 */
export const TAM_LO_BUSH_FADE_OPACITY = 0.35;

export interface TamLoSceneEnv {
  readonly fogUniforms: TamLoFogUniforms;
  syncVision(world: World, viewerTeam: TeamId, localBushIdx: number, deltaSeconds: number): void;
}

export interface TamLoArenaHandle {
  readonly group: THREE.Group;
  update(elapsedSeconds: number): void;
  dispose(): void;
}

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  // 3 crossed curved tapered blades forming a ~1.2m tall stylized grass tuft.
  const bladeParts: THREE.BufferGeometry[] = [];
  const angles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
  const leanOffsets = [0.16, 0.22, 0.18];
  const heights = [1.22, 1.14, 1.20];
  const widths = [0.22, 0.20, 0.22];

  for (let b = 0; b < angles.length; b += 1) {
    const segsY = 3;
    const h = heights[b]!;
    const halfW = widths[b]!;
    const lean = leanOffsets[b]!;
    const ang = angles[b]!;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let row = 0; row <= segsY; row += 1) {
      const t = row / segsY;
      const y = t * h;
      const w = halfW * (1 - t * 0.88);
      const out = t * t * lean;
      // Local blade: right axis (-sinA, cosA), outward normal axis (cosA, sinA)
      const cx = cosA * out;
      const cz = sinA * out;
      const rx = -sinA * w;
      const rz = cosA * w;
      const cr = 0.08 + t * 0.16;
      const cg = 0.22 + t * 0.30;
      const cb = 0.07 + t * 0.08;
      positions.push(cx - rx, y, cz - rz, cx + rx, y, cz + rz);
      colors.push(cr, cg, cb, cr, cg, cb);
      if (row < segsY) {
        const i0 = row * 2;
        indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    bladeParts.push(g);
  }
  const merged = mergeNormalized(bladeParts);
  for (const part of bladeParts) part.dispose();
  return merged;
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

  const fog = createTamLoFogController();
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
  groundMat.customProgramCacheKey = () => 'tam-lo-ground-v2';
  attachTamLoFogToMaterial(groundMat, fog.uniforms, 'ground');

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

  attachTamLoFogToMaterial(daisMat, fog.uniforms, 'dais');
  attachTamLoFogToMaterial(borderMat, fog.uniforms, 'border');
  attachTamLoFogToMaterial(rockMat, fog.uniforms, 'rock');
  attachTamLoFogToMaterial(rimMat, fog.uniforms, 'rim');
  attachTamLoFogToMaterial(trunkMat, fog.uniforms, 'trunk');
  attachTamLoFogToMaterial(foliageMat, fog.uniforms, 'foliage');

  group.add(rockInst, rimInst, trunkInst, foliageInst);
  geometries.push(rockGeo, rimGeo, trunkGeo, foliageGeo);
  materials.push(rockMat, rimMat, trunkMat, foliageMat);

  // 5. 18 bụi cỏ ẩn mình (InstancedMesh): cao ~1.2m, đung đưa nhẹ bằng shader, mờ 50% khi người chơi đứng trong bụi
  const bushRng = makeSeededRng(16082026);
  const bushTuftGeo = buildGrassTuftGeometry();
  const grassTimeUniform = { value: 0 };

  const makeBushMaterial = (transparent: boolean): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent,
      opacity: transparent ? TAM_LO_BUSH_FADE_OPACITY : 1.0,
      depthWrite: !transparent,
    });
    mat.customProgramCacheKey = () => (transparent ? 'tam-lo-bush-faded-v1' : 'tam-lo-bush-solid-v1');
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTamLoGrassTime = grassTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTamLoGrassTime;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
#include <begin_vertex>
{
  vec4 bWPos = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    bWPos = instanceMatrix * bWPos;
  #endif
  float swayAmt = pow(clamp(transformed.y / 1.2, 0.0, 1.0), 1.35);
  float phase = uTamLoGrassTime * 2.1 + bWPos.x * 0.65 + bWPos.z * 0.55;
  transformed.x += sin(phase) * 0.11 * swayAmt;
  transformed.z += cos(phase * 0.83) * 0.08 * swayAmt;
}
`,
        );
    };
    attachTamLoFogToMaterial(mat, fog.uniforms, transparent ? 'bush-fade' : 'bush-solid');
    return mat;
  };

  const bushSolidMat = makeBushMaterial(false);
  const bushFadedMat = makeBushMaterial(true);

  const tuftMatricesPerBush: THREE.Matrix4[][] = [];
  let totalTufts = 0;
  let maxTuftsInSingleBush = 1;
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    const bush = TAM_LO_BUSHES[bi]!;
    const list: THREE.Matrix4[] = [];
    for (let ci = 0; ci < bush.circles.length; ci += 1) {
      const c = bush.circles[ci]!;
      const countForCircle = 30;
      for (let k = 0; k < countForCircle; k += 1) {
        const radial = Math.sqrt(bushRng()) * (c.r - 0.25);
        const theta = bushRng() * Math.PI * 2;
        const tx = c.x + Math.cos(theta) * radial;
        const tz = c.z + Math.sin(theta) * radial;
        // Skip duplicate overlap inside previous circles of same bush for uniform density.
        let inPrevCircle = false;
        for (let pj = 0; pj < ci; pj += 1) {
          const pc = bush.circles[pj]!;
          if (Math.hypot(tx - pc.x, tz - pc.z) < pc.r * 0.72) {
            inPrevCircle = true;
            break;
          }
        }
        if (inPrevCircle) continue;
        const scXZ = 0.85 + bushRng() * 0.48;
        const scY = 0.90 + bushRng() * 0.25; // ~1.08..1.38m around 1.2m
        dummy.position.set(tx, 0, tz);
        dummy.rotation.set((bushRng() - 0.5) * 0.14, bushRng() * Math.PI * 2, (bushRng() - 0.5) * 0.14);
        dummy.scale.set(scXZ, scY, scXZ);
        dummy.updateMatrix();
        list.push(dummy.matrix.clone());
      }
    }
    tuftMatricesPerBush.push(list);
    totalTufts += list.length;
    if (list.length > maxTuftsInSingleBush) maxTuftsInSingleBush = list.length;
  }

  const bushSolidInst = new THREE.InstancedMesh(bushTuftGeo, bushSolidMat, Math.max(1, totalTufts));
  bushSolidInst.name = 'tam-lo-bushes-solid';
  bushSolidInst.receiveShadow = true;

  const bushFadedInst = new THREE.InstancedMesh(bushTuftGeo, bushFadedMat, maxTuftsInSingleBush);
  bushFadedInst.name = 'tam-lo-bushes-faded';
  bushFadedInst.count = 0;
  bushFadedInst.renderOrder = 4;
  // 16an: this instanced mesh starts with count 0, so three caches an EMPTY bounding sphere at the origin and frustum-culls it
  // everywhere else: the bush the local hero stood in used to vanish instead of fading. Never cull it.
  bushFadedInst.frustumCulled = false;

  const bushRanges: Array<{ readonly start: number; readonly count: number }> = [];
  let cursor = 0;
  for (let bi = 0; bi < tuftMatricesPerBush.length; bi += 1) {
    const mats = tuftMatricesPerBush[bi]!;
    bushRanges.push({ start: cursor, count: mats.length });
    for (let j = 0; j < mats.length; j += 1) {
      bushSolidInst.setMatrixAt(cursor + j, mats[j]!);
    }
    cursor += mats.length;
  }
  bushSolidInst.instanceMatrix.needsUpdate = true;

  let activeFadedBush = -1;
  const setLocalPlayerBush = (bushIndex: number): void => {
    const next = bushIndex >= 0 && bushIndex < bushRanges.length ? bushIndex : -1;
    if (next === activeFadedBush) return;
    if (activeFadedBush >= 0) {
      const prevRange = bushRanges[activeFadedBush]!;
      const prevMats = tuftMatricesPerBush[activeFadedBush]!;
      for (let j = 0; j < prevRange.count; j += 1) {
        bushSolidInst.setMatrixAt(prevRange.start + j, prevMats[j]!);
      }
    }
    if (next >= 0) {
      const nextRange = bushRanges[next]!;
      const nextMats = tuftMatricesPerBush[next]!;
      for (let j = 0; j < nextRange.count; j += 1) {
        bushSolidInst.setMatrixAt(nextRange.start + j, zeroMat);
        bushFadedInst.setMatrixAt(j, nextMats[j]!);
      }
      bushFadedInst.count = nextRange.count;
      bushFadedInst.instanceMatrix.needsUpdate = true;
    } else {
      bushFadedInst.count = 0;
    }
    bushSolidInst.instanceMatrix.needsUpdate = true;
    activeFadedBush = next;
  };

  group.add(bushSolidInst, bushFadedInst);
  geometries.push(bushTuftGeo);
  materials.push(bushSolidMat, bushFadedMat);

  const tamLoEnv: TamLoSceneEnv = {
    fogUniforms: fog.uniforms,
    syncVision(world: World, viewerTeam: TeamId, localBushIdx: number, deltaSeconds: number): void {
      fog.update(world, viewerTeam, deltaSeconds);
      setLocalPlayerBush(localBushIdx);
    },
  };
  group.userData.tamLoEnv = tamLoEnv;

  return {
    group,
    update(elapsedSeconds: number): void {
      grassTimeUniform.value = elapsedSeconds;
      const pulse = 0.72 + Math.sin(elapsedSeconds * 3.0) * 0.18;
      for (const m of animatedRings) {
        m.opacity = pulse;
      }
    },
    dispose(): void {
      fog.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
