import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';
import type { SimMatchMode } from '../../sim/types';
import { PALETTE } from '../palette';
import { getMemoryTier } from '../deviceTier';
import {
  TAM_LO_TREE_KINDS,
  createTamLoTreeField,
  getTamLoTouchTreeThresholds,
  loadTamLoTreeModels,
  tamLoTreeHash,
  tamLoTreeTint,
  type TamLoTreeInstance,
  type TamLoTreeKind,
} from './tamLoTrees';
import { createVertexLitSceneryMaterial } from './sceneryMaterial';
import { TAM_LO_TREE_IMPOSTOR_DIST, acquireTamLoTreeImpostorAtlas } from './treeImpostors';
import {
  createSurfaceMaterial,
  patchSurfaceToonShader,
  type ArenaTextureSet,
  type SurfaceToonShaderUniforms,
} from '../materials';
import {
  applyBoxSideUVs,
  applyVertexAO,
  createBeveledBoxGeometry,
  createCurvedHipRoofParts,
  mergeNormalized,
  transformGeometry,
} from './geometryUtils';

export interface BackdropHandle {
  group: THREE.Group;
  update?(elapsedSeconds: number): void;
  dispose(): void;
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Rolling outer hillside elevation for Tam Lộ (gentle hills beyond ±80m, tucked cleanly under map edge).
 */
export function tamLoOuterHillHeight(x: number, z: number): number {
  const maxCoord = Math.max(Math.abs(x), Math.abs(z));
  if (maxCoord < 80.0) {
    const tuck = smoothstep(78.5, 80.0, maxCoord);
    return -0.035 + 0.02 * tuck;
  }
  const boxDist = maxCoord - 80.0;
  const tSlope = smoothstep(1.5, 48.0, boxDist);
  const farRise = Math.pow(smoothstep(20.0, 185.0, boxDist), 1.35) * 9.2;
  const roll =
    (Math.sin(x * 0.028 + 0.7) * Math.cos(z * 0.032 - 0.5) * 0.5 + 0.5) * 5.0 +
    (Math.sin(x * 0.062 - z * 0.049) * 0.5 + 0.5) * 2.0;
  const riverDiag = (x + z) / 52.0;
  const riverValley = 1.0 - 0.48 * Math.exp(-(riverDiag * riverDiag));
  return -0.015 + (0.04 + farRise + roll) * tSlope * riverValley;
}

function outerHillHeight(x: number, z: number, mode: SimMatchMode = 'loiDai'): number {
  if (mode === 'tamLo') {
    return tamLoOuterHillHeight(x, z);
  }
  const boxDist =
    mode === 'theLucChien'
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
 * Builds a border-hugging 4-sector trapezoidal outer terrain mesh around [-80, 80]
 * with zero interior overlap beyond a 1.5m under-edge tuck and smooth grid density near the map edge.
 */
function buildTamLoOuterMeadowGeometry(
  innerTuckHalf = 78.5,
  borderHalf = 80.0,
  outerHalf = 310.0,
  lateralSegs = 64,
  radialRings = 24,
): THREE.BufferGeometry {
  const radii: number[] = [innerTuckHalf, borderHalf];
  const outerSpan = outerHalf - borderHalf;
  for (let r = 1; r <= radialRings; r += 1) {
    const t = r / radialRings;
    radii.push(borderHalf + outerSpan * Math.pow(t, 1.65));
  }

  const ringCount = radii.length;
  const cols = lateralSegs + 1;
  const sectorVerts = ringCount * cols;
  const totalVerts = sectorVerts * 4;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  // Map (sector, u, r) -> world (x, z), where u in [-1, 1] runs left-to-right when viewed from inside facing outward
  const evalSectorXZ = (sector: number, u: number, r: number): [number, number] => {
    if (sector === 0) return [u * r, -r]; // North (-Z)
    if (sector === 1) return [-u * r, r]; // South (+Z)
    if (sector === 2) return [-r, -u * r]; // West (-X)
    return [r, u * r]; // East (+X)
  };

  for (let s = 0; s < 4; s += 1) {
    const baseV = s * sectorVerts;
    for (let ri = 0; ri < ringCount; ri += 1) {
      const r = radii[ri]!;
      for (let ci = 0; ci < cols; ci += 1) {
        const u = -1 + (2 * ci) / lateralSegs;
        const [wx, wz] = evalSectorXZ(s, u, r);
        const wy = tamLoOuterHillHeight(wx, wz);
        const vi = baseV + ri * cols + ci;
        positions[vi * 3] = wx;
        positions[vi * 3 + 1] = wy;
        positions[vi * 3 + 2] = wz;
        uvs[vi * 2] = wx * 0.04;
        uvs[vi * 2 + 1] = wz * 0.04;
      }
    }

    // Determine triangle winding once from a flat outward quad so normals always point +Y
    const [ax, az] = evalSectorXZ(s, 0, radii[1]!);
    const [bx, bz] = evalSectorXZ(s, 2 / lateralSegs, radii[1]!);
    const [cx, cz] = evalSectorXZ(s, 0, radii[2]!);
    const crossY = (cz - az) * (bx - ax) - (cx - ax) * (bz - az);
    const flip = crossY < 0;

    for (let ri = 0; ri < ringCount - 1; ri += 1) {
      for (let ci = 0; ci < lateralSegs; ci += 1) {
        const a = baseV + ri * cols + ci;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (!flip) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildTamLoOuterPineGeometry(): THREE.BufferGeometry {
  const c1 = new THREE.ConeGeometry(1.45, 2.3, 7);
  transformGeometry(c1, { y: 2.65 });
  const c2 = new THREE.ConeGeometry(1.12, 1.9, 7);
  transformGeometry(c2, { y: 3.85 });
  const c3 = new THREE.ConeGeometry(0.74, 1.45, 7);
  transformGeometry(c3, { y: 4.85 });
  const merged = mergeNormalized([c1, c2, c3]);
  c1.dispose();
  c2.dispose();
  c3.dispose();
  applyVertexAO(merged, (_x, y) => 0.72 + 0.28 * Math.min(1, Math.max(0, (y - 1.5) / 3.8)));
  return merged;
}

function buildTamLoOuterBroadleafGeometry(): THREE.BufferGeometry {
  const lobes: Array<{ x: number; y: number; z: number; r: number }> = [
    { x: 0, y: 3.15, z: 0, r: 0.78 },
    { x: 0.48, y: 2.75, z: 0.28, r: 0.54 },
    { x: -0.46, y: 2.82, z: 0.24, r: 0.52 },
    { x: 0.05, y: 2.78, z: -0.48, r: 0.54 },
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const lb of lobes) {
    const g = new THREE.IcosahedronGeometry(lb.r, 1);
    transformGeometry(g, { x: lb.x, y: lb.y, z: lb.z, sy: 0.88 });
    parts.push(g);
  }
  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  applyVertexAO(merged, (_x, y, _z, _nx, ny) => {
    const heightNorm = Math.max(0, Math.min(1, (y - 2.2) / 1.8));
    return 0.68 + 0.22 * heightNorm + 0.10 * Math.max(0, ny);
  });
  return merged;
}

function buildTamLoOuterShrubGeometry(): THREE.BufferGeometry {
  const puffs: Array<{ x: number; y: number; z: number; r: number; sy: number }> = [
    { x: 0, y: 0.52, z: 0, r: 0.68, sy: 0.78 },
    { x: 0.46, y: 0.38, z: 0.24, r: 0.48, sy: 0.74 },
    { x: -0.42, y: 0.40, z: -0.22, r: 0.50, sy: 0.75 },
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const pf of puffs) {
    const g = new THREE.IcosahedronGeometry(pf.r, 1);
    transformGeometry(g, { x: pf.x, y: pf.y, z: pf.z, sy: pf.sy });
    parts.push(g);
  }
  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  applyVertexAO(merged, (_x, y, _z, _nx, ny) => 0.64 + 0.26 * Math.min(1, Math.max(0, y / 1.0)) + 0.10 * Math.max(0, ny));
  return merged;
}

function createTamLoBackdrop(
  sunDirection: THREE.Vector3,
  textures?: ArenaTextureSet,
): BackdropHandle {
  const group = new THREE.Group();
  group.name = 'arena-backdrop';
  const resources: Array<{ dispose(): void }> = [];

  // 1. Bright Daytime Sky Dome with Pale-Blue Horizon Gradient & Wispy Clouds
  const skyGeo = new THREE.SphereGeometry(360, 28, 18);
  const cloudTimeUniform = { value: 0 };
  const skyMat = new OutputShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x52a8eb) },
      uMid: { value: new THREE.Color(0x94d2fa) },
      uHorizon: { value: new THREE.Color(0xdcf0ff) },
      uSunColor: { value: new THREE.Color(0xfff5d6) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uCloudTime: cloudTimeUniform,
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
uniform float uCloudTime;
varying vec3 vDir;

float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = skyHash(i);
  float b = skyHash(i + vec2(1.0, 0.0));
  float c = skyHash(i + vec2(0.0, 1.0));
  float d = skyHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec3 dir = normalize(vDir);
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.25, h));
  col = mix(col, uZenith, smoothstep(0.24, 0.85, h));

  // Warm sun halo
  float sunDot = max(dot(dir, uSunDir), 0.0);
  float halo = pow(sunDot, 14.0) * 0.16 + pow(sunDot, 120.0) * 0.42;
  col += uSunColor * halo;

  // Lightweight wispy clouds above the horizon band
  float cloudMask = smoothstep(0.035, 0.22, h) * smoothstep(0.98, 0.42, h);
  if (cloudMask > 0.005) {
    vec2 cloudUv = dir.xz / max(0.18, h + 0.08) * 1.45 + vec2(uCloudTime * 0.012, uCloudTime * 0.005);
    float n = skyNoise(cloudUv) * 0.56
            + skyNoise(cloudUv * 2.13 + vec2(4.7, 1.9)) * 0.29
            + skyNoise(cloudUv * 4.41 + vec2(9.2, 5.3)) * 0.15;
    float puff = smoothstep(0.55, 0.80, n) * cloudMask * 0.68;
    vec3 cloudCol = mix(vec3(0.90, 0.96, 1.0), vec3(1.0, 0.99, 0.96), 0.45 + 0.55 * sunDot);
    col = mix(col, cloudCol, puff);
  }

  // Below horizon stays matched to horizon mist so no dark band appears at edges
  float below = clamp(-dir.y * 6.0, 0.0, 1.0);
  col = mix(col, uHorizon, below);

  gl_FragColor = vec4(col, 1.0);
}`,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'sky-dome';
  skyMesh.layers.set(2);
  skyMesh.renderOrder = 3; // last of the solid things: only where nothing covers it
  group.add(skyMesh);
  resources.push(skyGeo, skyMat);

  // 2. Seamless Rolling Green Meadow Outer Terrain (no brick tiles, blends smoothly from map edge)
  const meadowGeo = buildTamLoOuterMeadowGeometry();
  const meadowMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: textures?.snow.normalMap ?? null,
    normalScale: 0.26,
    aoMap: null,
    color: 0xffffff,
    rimStrength: 0,
    specularStrength: 0.012,
    shininess: 14,
  });
  meadowMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, meadowMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMeadowWPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvMeadowWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec3 vMeadowWPos;

float mHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mHash(i), mHash(i + vec2(1.0, 0.0)), u.x),
    mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  vec2 p = vMeadowWPos.xz;
  float boxDist = max(0.0, max(abs(p.x), abs(p.y)) - 80.0);

  // Multi-scale organic grass tone variation (linear color space)
  float macroPatch = mNoise(p * 0.032) * 0.65 + mNoise(p * 0.075 + vec2(5.2, 3.1)) * 0.35;
  float midPatch = mNoise(p * 0.16 + vec2(11.3, 7.7));
  float bladeGrain = mNoise(p * 1.45) * 0.6 + mNoise(p * 3.7 + vec2(2.1, 8.4)) * 0.4;
  float hillSun = clamp(vMeadowWPos.y * 0.08, 0.0, 1.0);

  vec3 borderMoss = vec3(0.088, 0.162, 0.046);
  vec3 coolMeadow = vec3(0.078, 0.172, 0.046);
  vec3 lushMeadow = vec3(0.118, 0.238, 0.058);
  vec3 sunlitMeadow = vec3(0.184, 0.308, 0.076);
  vec3 goldenClover = vec3(0.214, 0.282, 0.078);

  vec3 grassCol = mix(coolMeadow, lushMeadow, smoothstep(0.24, 0.72, macroPatch));
  grassCol = mix(grassCol, sunlitMeadow, smoothstep(0.45, 0.88, midPatch * 0.65 + hillSun * 0.55));
  grassCol = mix(grassCol, goldenClover, smoothstep(0.66, 0.90, macroPatch * 0.6 + midPatch * 0.4) * 0.42);

  // Fine blade variation so close-up ground reads as grassy turf rather than flat plastic
  grassCol *= mix(0.86, 1.16, bladeGrain);

  // Smooth transition from map border forest floor into open sunlit hills
  float edgeBlend = smoothstep(0.0, 10.0, boxDist);
  diffuseColor.rgb = mix(borderMoss * mix(0.88, 1.12, bladeGrain), grassCol, edgeBlend);
}`,
      );
  };
  meadowMat.customProgramCacheKey = () => 'tam-lo-outer-meadow-v1';

  const meadowMesh = new THREE.Mesh(meadowGeo, meadowMat);
  meadowMesh.name = 'outer-meadow-terrain';
  meadowMesh.renderOrder = 2;
  meadowMesh.receiveShadow = false;
  meadowMesh.castShadow = false;
  group.add(meadowMesh);
  resources.push(meadowGeo, meadowMat);

  // 3. Lush Instanced Tree & Shrub Groves Matching Map Style (Zero Snow)
  const rng = makeSeededRng(20261219);
  interface OuterTree {
    x: number;
    y: number;
    z: number;
    radius: number;
    heightScale: number;
    ry: number;
    isBroadleaf: boolean;
    tintHex: number;
  }
  interface OuterShrub {
    x: number;
    y: number;
    z: number;
    scaleXZ: number;
    scaleY: number;
    ry: number;
    tintHex: number;
  }

  const PINE_TINTS = [0xdcf7d4, 0xc8edb9, 0xe8fbd6, 0xbce6b0, 0xd4f2c6] as const;
  const LEAF_GREEN_TINTS = [0x4ba33c, 0x62b846, 0x3f8f34, 0x7bc652, 0x56ac42] as const;
  const LEAF_ACCENT_TINTS = [0xe89b32, 0xdf6e2c, 0xedb844] as const;
  const SHRUB_TINTS = [0x489b3b, 0x5cb344, 0x3d8832, 0x6ec04e] as const;

  const trees: OuterTree[] = [];
  const shrubs: OuterShrub[] = [];

  // Cluster centers arranged around the outer meadow (close transition belt + rolling outer groves)
  const clusters: Array<{ cx: number; cz: number; count: number; spread: number; scaleBias: number }> = [];
  for (let i = 0; i < 42; i += 1) {
    const angle = (i / 42) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const isNear = i % 3 === 0;
    const bandDist = isNear ? 6 + rng() * 14 : 24 + rng() * 98;
    // Project radial ray onto square perimeter [-80, 80] + bandDist
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const maxAbs = Math.max(Math.abs(cosA), Math.abs(sinA)) || 1;
    const edgeR = 80.0 / maxAbs;
    const r = edgeR + bandDist;
    const cx = cosA * r;
    const cz = sinA * r;
    clusters.push({
      cx,
      cz,
      count: isNear ? 5 + Math.floor(rng() * 4) : 7 + Math.floor(rng() * 6),
      spread: isNear ? 4.8 : 7.5 + rng() * 4.5,
      scaleBias: isNear ? 1.05 : 1.2 + rng() * 0.55,
    });
  }

  for (const cl of clusters) {
    for (let k = 0; k < cl.count; k += 1) {
      const ang = rng() * Math.PI * 2;
      const dist = Math.pow(rng(), 0.7) * cl.spread;
      const tx = cl.cx + Math.cos(ang) * dist;
      const tz = cl.cz + Math.sin(ang) * dist;
      if (Math.abs(tx) < 83.2 && Math.abs(tz) < 83.2) continue;

      const isBroadleaf = rng() < 0.46;
      const isAccent = isBroadleaf && rng() < 0.18;
      const tintPool = !isBroadleaf ? PINE_TINTS : isAccent ? LEAF_ACCENT_TINTS : LEAF_GREEN_TINTS;
      const tintHex = tintPool[Math.floor(rng() * tintPool.length)]!;
      const centerFactor = 1.0 - Math.min(1, dist / Math.max(1, cl.spread)) * 0.28;
      const radius = (1.15 + rng() * 0.65) * cl.scaleBias * centerFactor;
      const heightScale = (1.0 + rng() * 0.55) * cl.scaleBias * centerFactor;

      trees.push({
        x: tx,
        y: tamLoOuterHillHeight(tx, tz) - 0.18,
        z: tz,
        radius,
        heightScale,
        ry: rng() * Math.PI * 2,
        isBroadleaf,
        tintHex,
      });
    }

    // Lush low shrubs around cluster skirts for dense organic silhouettes
    const shrubCount = 4 + Math.floor(rng() * 4);
    for (let s = 0; s < shrubCount; s += 1) {
      const ang = rng() * Math.PI * 2;
      const dist = (0.35 + rng() * 0.78) * cl.spread;
      const sx = cl.cx + Math.cos(ang) * dist;
      const sz = cl.cz + Math.sin(ang) * dist;
      if (Math.abs(sx) < 82.8 && Math.abs(sz) < 82.8) continue;
      shrubs.push({
        x: sx,
        y: tamLoOuterHillHeight(sx, sz) - 0.08,
        z: sz,
        scaleXZ: (1.05 + rng() * 0.75) * (cl.scaleBias * 0.9),
        scaleY: 0.95 + rng() * 0.65,
        ry: rng() * Math.PI * 2,
        tintHex: SHRUB_TINTS[Math.floor(rng() * SHRUB_TINTS.length)]!,
      });
    }
  }

  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.29, 2.25, 6);
  transformGeometry(trunkGeo, { y: 1.125 });
  const pineGeo = buildTamLoOuterPineGeometry();
  const broadleafGeo = buildTamLoOuterBroadleafGeometry();
  const shrubGeo = buildTamLoOuterShrubGeometry();

  const trunkMat = createSurfaceMaterial('generic', {
    map: textures?.wood.map ?? null,
    normalMap: textures?.wood.normalMap ?? null,
    color: 0x6e4b30,
    rimStrength: 0,
    specularStrength: 0,
  });
  const pineMat = createSurfaceMaterial('generic', {
    map: textures?.pine.map ?? null,
    normalMap: textures?.pine.normalMap ?? null,
    color: 0xffffff,
    vertexColors: true,
    normalScale: 0.3,
    rimStrength: 0.06,
    specularStrength: 0,
  });
  const broadleafMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: null,
    color: 0xffffff,
    vertexColors: true,
    rimStrength: 0.08,
    specularStrength: 0.02,
  });
  const shrubMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: null,
    color: 0xffffff,
    vertexColors: true,
    rimStrength: 0.06,
    specularStrength: 0,
  });

  const pineTrees = trees.filter((t) => !t.isBroadleaf);
  const broadleafTrees = trees.filter((t) => t.isBroadleaf);

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trees.length));
  trunkInst.name = 'outer-meadow-trunks';
  trunkInst.count = trees.length;

  const pineInst = new THREE.InstancedMesh(pineGeo, pineMat, Math.max(1, pineTrees.length));
  pineInst.name = 'outer-meadow-pines';
  pineInst.count = pineTrees.length;

  const broadleafInst = new THREE.InstancedMesh(broadleafGeo, broadleafMat, Math.max(1, broadleafTrees.length));
  broadleafInst.name = 'outer-meadow-broadleaf';
  broadleafInst.count = broadleafTrees.length;

  const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, Math.max(1, shrubs.length));
  shrubInst.name = 'outer-meadow-shrubs';
  shrubInst.count = shrubs.length;

  const dummy = new THREE.Object3D();
  const tempCol = new THREE.Color();
  let pineIdx = 0;
  let leafIdx = 0;

  for (let i = 0; i < trees.length; i += 1) {
    const tr = trees[i]!;
    const trunkScale = Math.max(0.75, tr.radius / 1.4);
    dummy.position.set(tr.x, tr.y, tr.z);
    dummy.rotation.set(0, tr.ry, 0);
    dummy.scale.set(trunkScale, tr.heightScale, trunkScale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    if (!tr.isBroadleaf) {
      const pineSx = tr.radius / 1.45;
      dummy.scale.set(pineSx, tr.heightScale, pineSx);
      dummy.updateMatrix();
      pineInst.setMatrixAt(pineIdx, dummy.matrix);
      pineInst.setColorAt(pineIdx, tempCol.setHex(tr.tintHex));
      pineIdx += 1;
    } else {
      dummy.scale.set(tr.radius, tr.heightScale, tr.radius);
      dummy.updateMatrix();
      broadleafInst.setMatrixAt(leafIdx, dummy.matrix);
      broadleafInst.setColorAt(leafIdx, tempCol.setHex(tr.tintHex));
      leafIdx += 1;
    }
  }
  for (let i = 0; i < shrubs.length; i += 1) {
    const sh = shrubs[i]!;
    dummy.position.set(sh.x, sh.y, sh.z);
    dummy.rotation.set(0, sh.ry, 0);
    dummy.scale.set(sh.scaleXZ, sh.scaleY, sh.scaleXZ);
    dummy.updateMatrix();
    shrubInst.setMatrixAt(i, dummy.matrix);
    shrubInst.setColorAt(i, tempCol.setHex(sh.tintHex));
  }

  trunkInst.instanceMatrix.needsUpdate = true;
  pineInst.instanceMatrix.needsUpdate = true;
  if (pineInst.instanceColor) pineInst.instanceColor.needsUpdate = true;
  broadleafInst.instanceMatrix.needsUpdate = true;
  if (broadleafInst.instanceColor) broadleafInst.instanceColor.needsUpdate = true;
  shrubInst.instanceMatrix.needsUpdate = true;
  if (shrubInst.instanceColor) shrubInst.instanceColor.needsUpdate = true;

  group.add(trunkInst, pineInst, broadleafInst, shrubInst);
  resources.push(
    trunkGeo,
    trunkMat,
    pineGeo,
    pineMat,
    broadleafGeo,
    broadleafMat,
    shrubGeo,
    shrubMat,
  );

  // Task 32: swap the code-built outer trees / shrubs for the tree models once loaded (fallback = the meshes above).
  let disposed = false;
  void loadTamLoTreeModels().then((models) => {
    if (!models || disposed) return;
    const specs: TamLoTreeInstance[] = [];
    for (const tr of trees) {
      const h = tamLoTreeHash(tr.x, tr.z, 5);
      const accent = tr.isBroadleaf && (LEAF_ACCENT_TINTS as readonly number[]).includes(tr.tintHex);
      const kind: TamLoTreeKind = accent ? (h < 0.5 ? 'phongDo' : 'nganHanh') : h < 0.55 ? 'thong' : 'thongNon';
      specs.push({ kind, x: tr.x, y: tr.y, z: tr.z, ry: tr.ry, radius: tr.radius * 1.2, heightScale: tr.heightScale, tint: tamLoTreeTint(tr.x, tr.z) });
    }
    for (const sh of shrubs) {
      specs.push({ kind: 'bui', x: sh.x, y: sh.y, z: sh.z, ry: sh.ry, radius: sh.scaleXZ * 0.8, heightScale: sh.scaleY, tint: tamLoTreeTint(sh.x, sh.z) });
    }
    const touchScenery = getMemoryTier() !== 'full';
    const kindMats = {} as Record<TamLoTreeKind, THREE.Material[]>;
    for (const k of TAM_LO_TREE_KINDS) {
      const model = models[k];
      const maps = model.lods ? [model.map, model.lods[0].map, model.lods[1].map] : [model.map];
      kindMats[k] = maps.map((map) => {
        const m = touchScenery
          ? createVertexLitSceneryMaterial({ map, color: 0xffffff, rimStrength: 0.05, specularStrength: 0, cacheTag: 'outer-tree' })
          : createSurfaceMaterial('generic', { map, normalMap: null, color: 0xffffff, rimStrength: 0.05, specularStrength: 0 });
        resources.push(m);
        return m;
      });
    }
    const atlasLease = touchScenery ? acquireTamLoTreeImpostorAtlas(models) : null;
    if (atlasLease) resources.push({ dispose: () => atlasLease.release() });
    const field = createTamLoTreeField(models, specs, kindMats, 'outer-meadow-tree', {
      thresholds: touchScenery ? getTamLoTouchTreeThresholds() : undefined,
      impostorAtlas: atlasLease?.atlas,
      impostorDist: TAM_LO_TREE_IMPOSTOR_DIST,
    });
    group.remove(trunkInst, pineInst, broadleafInst, shrubInst);
    trunkInst.dispose();
    pineInst.dispose();
    broadleafInst.dispose();
    shrubInst.dispose();
    group.add(field.group);
    resources.push({ dispose: () => field.dispose() });
  });

  return {
    group,
    update(elapsedSeconds: number): void {
      cloudTimeUniform.value = elapsedSeconds;
    },
    dispose(): void {
      disposed = true;
      for (const r of resources) {
        r.dispose();
      }
    },
  };
}

/**
 * Builds the pale blue daytime sky gradient dome, undulating outer terrain,
 * and distant misty trees & pavilion rooftops outside the courtyard walls.
 */
export function createArenaBackdrop(
  sunDirection: THREE.Vector3,
  mode: SimMatchMode = 'loiDai',
  textures?: ArenaTextureSet,
): BackdropHandle {
  if (mode === 'tamLo') {
    return createTamLoBackdrop(sunDirection, textures);
  }
  const isTlc = mode === 'theLucChien';
  const group = new THREE.Group();
  group.name = 'arena-backdrop';
  const resources: Array<{ dispose(): void }> = [];

  // 1. Daytime Sky Gradient Dome
  const skyGeo = new THREE.SphereGeometry(isTlc ? 195 : 145, 24, 16);
  const skyMat = new OutputShaderMaterial({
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
  skyMesh.renderOrder = 3; // last of the solid things: only where nothing covers it
  group.add(skyMesh);
  resources.push(skyGeo, skyMat);

  // 2. Outer Undulating Terrain Skirt
  const outerSize = isTlc ? 340 : 240;
  const outerGroundGeo = new THREE.PlaneGeometry(outerSize, outerSize, 48, 48);
  outerGroundGeo.rotateX(-Math.PI / 2);
  const ogPos = outerGroundGeo.getAttribute('position');
  for (let i = 0; i < ogPos.count; i++) {
    const x = ogPos.getX(i);
    const z = ogPos.getZ(i);
    ogPos.setY(i, outerHillHeight(x, z, mode));
  }
  outerGroundGeo.computeVertexNormals();

  const outerGroundMat = createSurfaceMaterial('snow', {
    color: PALETTE.snowTint,
    repeat: [16, 16],
    rimStrength: 0,
    specularStrength: 0.05,
  });
  const outerGroundMesh = new THREE.Mesh(outerGroundGeo, outerGroundMat);
  outerGroundMesh.receiveShadow = true;
  outerGroundMesh.name = 'outer-snow-terrain';
  outerGroundMesh.renderOrder = 2;
  group.add(outerGroundMesh);
  resources.push(outerGroundGeo, outerGroundMat);

  // 3. Distant Outer Snow-Covered Pines (InstancedMesh)
  const rng = makeSeededRng(202612);
  const treePositions: Array<{ x: number; y: number; z: number; s: number; ry: number }> = [];

  for (let i = 0; i < (isTlc ? 200 : 120) && treePositions.length < 88; i++) {
    const angle = rng() * Math.PI * 2;
    const radius = isTlc ? 34 + rng() * 82 : 26.5 + rng() * 52;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    if (isTlc) {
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
  const pavCoords: Array<{ x: number; z: number; ry: number; s: number }> = isTlc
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
