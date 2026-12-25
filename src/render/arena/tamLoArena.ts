import * as THREE from 'three';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAINS,
  TAM_LO_HOMES,
} from '../../sim/tamLo/mapConfig';
import { tamLoArcBulge } from '../../sim/tamLo/baseShape';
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
import { applyVertexAO, createBeveledBoxGeometry, mergeNormalized, transformGeometry } from './geometryUtils';
import { getMemoryTier } from '../deviceTier';
import {
  getTamLoBaseGeometrySpec,
  TAM_LO_BASE_ELEVATION,
  tamLoGroundHeight,
} from './tamLoHeight';
import {
  attachTamLoOcclusionToMaterial,
  createTamLoOcclusionController,
  type TamLoOcclusionUniforms,
} from './tamLoOcclusion';
import {
  TAM_LO_MASK_TEX_SIZE,
  TAM_LO_AUTUMN_CROWN_RADIUS,
  TAM_LO_MAX_ARENA_INSTANCES,
  TAM_LO_PINE_CROWN_RADIUS,
  buildTamLoAutumnCrownGeometry,
  buildTamLoBoulderGeometry,
  buildTamLoShoreDecor,
  buildTamLoGridProps,
  buildTamLoPineGeometry,
  createTamLoTerrainMasks,
  makeTamLoRng,
  tamLoRiverSignedDistance,
} from './tamLoTerrainData';
import { refreshStillShadows } from '../shadows';
import { ensureSimplifierReady } from '../character/lod';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TAM_LO_GROUND_TINT_RANGE, createTamLoGroundBaker } from './tamLoGround';
import { TAM_LO_DETAIL_KEYS, TAM_LO_GROUND_TEX_AVG, loadTamLoArenaTexturesAsync, type TamLoDetailTexKey } from './tamLoTextures';
import {
  TAM_LO_TREE_KINDS,
  createTamLoInstancedField,
  createTamLoTreeField,
  getTamLoRockLodThresholds,
  getTamLoTouchTreeThresholds,
  loadTamLoTreeModels,
  tamLoTreeHash,
  tamLoTreeTint,
  type TamLoTreeInstance,
  type TamLoTreeKind,
} from './tamLoTrees';
import { createVertexLitSceneryMaterial } from './sceneryMaterial';
import {
  TAM_LO_TREE_IMPOSTOR_DIST,
  acquireTamLoTreeImpostorAtlas,
  extractCameraYaw,
  type TamLoTreeImpostorAtlas,
} from './treeImpostors';

/**
 * Opacity of the bush the local hero stands in (the whole tuft group of that bush is drawn with `bushFadedMat`).
 * To swap in a new bush model later, replace `bushTuftGeo` (or the tuft instances) - this single constant + `setLocalPlayerBush`
 * are the only places that decide how a bush fades.
 */
export const TAM_LO_BUSH_FADE_OPACITY = 0.35;

/** Subtle low-frequency tone pull from blurred map-art so regions keep their painted colour mood without losing sharpness. */
const TAM_LO_MACRO_TINT_STRENGTH = 0.36;

export interface TamLoSceneEnv {
  readonly fogUniforms: TamLoFogUniforms;
  readonly occlusionUniforms: TamLoOcclusionUniforms;
  syncVision(world: World, viewerTeam: TeamId, localBushIdx: number, deltaSeconds: number): void;
  /** Draws the pictures that are worked out once (ground); cheap when nothing changed. Call before the scene is drawn. */
  prepare(renderer: THREE.WebGLRenderer, lite: boolean): void;
  /** The graphics card lost its memory. */
  invalidate(): void;
  updateOcclusion(
    heroPos: { readonly x: number; readonly y: number; readonly z: number } | null,
    isAlive: boolean,
    camera: THREE.Camera | null,
    deltaSeconds: number,
  ): void;
}

export interface TamLoArenaHandle {
  readonly group: THREE.Group;
  update(elapsedSeconds: number): void;
  dispose(): void;
}

/** The river as squares of 2 m: only where the mask has water, so the dry land does not pay for it. */
function buildTamLoWaterGeometry(mask: THREE.DataTexture): THREE.BufferGeometry {
  const size = TAM_LO_MASK_TEX_SIZE;
  const data = mask.image.data as ArrayLike<number>;
  const cells = TAM_LO_ARENA_HALF_SIZE;
  const step = size / cells;
  const positions: number[] = [];
  for (let cx = 0; cx < cells; cx += 1) {
    for (let cz = 0; cz < cells; cz += 1) {
      let wet = false;
      // One texel further than the square: the mask is read smoothed.
      const v0 = Math.max(0, Math.floor(cx * step) - 1);
      const v1 = Math.min(size - 1, Math.ceil((cx + 1) * step) + 1);
      const u0 = Math.max(0, Math.floor(cz * step) - 1);
      const u1 = Math.min(size - 1, Math.ceil((cz + 1) * step) + 1);
      for (let v = v0; v <= v1 && !wet; v += 1) {
        for (let u = u0; u <= u1 && !wet; u += 1) wet = data[(v * size + u) * 4 + 2]! > 60;
      }
      if (!wet) continue;
      const x = cx * 2 - TAM_LO_ARENA_HALF_SIZE;
      const z = cz * 2 - TAM_LO_ARENA_HALF_SIZE;
      positions.push(x, 0, z, x, 0, z + 2, x + 2, 0, z, x + 2, 0, z, x, 0, z + 2, x + 2, 0, z + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  return geo;
}

/** 256 x 256 random numbers that repeat without a seam. */
function createTamLoNoiseTexture(): THREE.DataTexture {
  const data = new Uint8Array(256 * 256);
  const rng = makeTamLoRng(49);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.floor(rng() * 256);
  const tex = new THREE.DataTexture(data, 256, 256, THREE.RedFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  // 3 crossed curved tapered blades forming a ~1.2m tall stylized grass/reed tuft.
  const bladeParts: THREE.BufferGeometry[] = [];
  const angles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
  const leanOffsets = [0.16, 0.22, 0.18];
  const heights = [1.24, 1.16, 1.22];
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
      const cx = cosA * out;
      const cz = sinA * out;
      const rx = -sinA * w;
      const rz = cosA * w;
      const cr = 0.12 + t * 0.10;
      const cg = 0.33 + t * 0.19;
      const cb = 0.10 + t * 0.07;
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

function buildBambooStalkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Slender segmented bamboo culm (~2.35m tall, ~4cm radius)
  const culm = new THREE.CylinderGeometry(0.036, 0.052, 2.35, 5, 3);
  transformGeometry(culm, { y: 1.175 });
  const cPos = culm.getAttribute('position');
  const cCol = new Float32Array(cPos.count * 3);
  for (let i = 0; i < cPos.count; i += 1) {
    const y = cPos.getY(i);
    const t = Math.max(0, Math.min(1, y / 2.35));
    cPos.setX(i, cPos.getX(i) + t * t * 0.14);
    const shade = 0.82 + t * 0.24;
    cCol[i * 3] = 0.15 * shade;
    cCol[i * 3 + 1] = 0.42 * shade;
    cCol[i * 3 + 2] = 0.14 * shade;
  }
  culm.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
  culm.computeVertexNormals();
  parts.push(culm);

  // 4 slender bamboo leaf blades emerging from upper nodes
  const leafSpecs = [
    { y: 1.42, ang: 0.4, len: 0.48 },
    { y: 1.70, ang: 2.3, len: 0.52 },
    { y: 1.98, ang: 4.1, len: 0.46 },
    { y: 2.22, ang: 5.5, len: 0.42 },
  ];
  for (const ls of leafSpecs) {
    const cosA = Math.cos(ls.ang);
    const sinA = Math.sin(ls.ang);
    const rx = -sinA * 0.095;
    const rz = cosA * 0.095;
    const bx = 0.14 * Math.pow(ls.y / 2.35, 2);
    const positions = new Float32Array([
      bx - rx, ls.y, -rz,
      bx + rx, ls.y, rz,
      bx + cosA * ls.len * 0.5 - rx * 0.65, ls.y + 0.11, sinA * ls.len * 0.5 - rz * 0.65,
      bx + cosA * ls.len * 0.5 + rx * 0.65, ls.y + 0.11, sinA * ls.len * 0.5 + rz * 0.65,
      bx + cosA * ls.len, ls.y - 0.04, sinA * ls.len,
    ]);
    const colors = new Float32Array([
      0.14, 0.44, 0.14,
      0.14, 0.44, 0.14,
      0.18, 0.55, 0.17,
      0.18, 0.55, 0.17,
      0.22, 0.62, 0.20,
    ]);
    const leaf = new THREE.BufferGeometry();
    leaf.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    leaf.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    leaf.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    leaf.computeVertexNormals();
    parts.push(leaf);
  }

  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function buildBaseWallBlockGeometry(): THREE.BufferGeometry {
  // Unit 1x1x1 block spanning y in [0, 1.0] for wall body & wider coping slabs.
  const geo = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  transformGeometry(geo, { y: 0.5 });
  applyVertexAO(geo, (_x, y, _z, _nx, ny) => {
    if (y < 0.08) return 0.64;
    if (ny > 0.5) return 1.0;
    return 0.78 + 0.20 * Math.min(1, Math.max(0, y));
  });
  return geo;
}

function buildWallPillarGeometry(): THREE.BufferGeometry {
  // Square stone bastion pillar with overhanging stone plinth cap, normalized to y in [0, 1.0], width 1.0.
  const body = new THREE.BoxGeometry(1.0, 0.84, 1.0);
  transformGeometry(body, { y: 0.42 });
  const cap = new THREE.BoxGeometry(1.16, 0.16, 1.16);
  transformGeometry(cap, { y: 0.92 });
  const merged = mergeNormalized([body, cap]);
  body.dispose();
  cap.dispose();
  applyVertexAO(merged, (_x, y, _z, _nx, ny) => {
    if (y < 0.08) return 0.62;
    if (y > 0.78 && y < 0.86) return 0.78;
    if (ny > 0.5) return 1.0;
    return 0.84 + 0.12 * y;
  });
  return merged;
}

function buildCampEmberBedGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bed = new THREE.CylinderGeometry(0.44, 0.50, 0.09, 10);
  transformGeometry(bed, { y: 0.045 });
  parts.push(bed);
  for (let i = 0; i < 3; i += 1) {
    const ang = (i / 3) * Math.PI + 0.25;
    const log = new THREE.CylinderGeometry(0.06, 0.07, 0.78, 6);
    transformGeometry(log, { y: 0.11, rx: Math.PI / 2 - 0.18, ry: ang });
    parts.push(log);
  }
  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Xây dựng bản đồ Tam Lộ 160x160m theo lưới `TAM_LO_GRID` + ảnh `public/tamlo/map-art.webp`:
 * - Nền đất lọc tuyến tính từ DataTexture 320x320 + macro map-art + chỗ nạp 5 texture lặp `/tamlo/tex/*.webp`
 * - Nước nông bán trong suốt gợn sóng tại class 5 (+0.05m)
 * - Vách cây/đá instanced tất định (thông + ~25% cây tán tròn lá đỏ/cam + đá thấp + viền núi/rừng)
 * - Tường căn cứ đá class 7 (~1.4m), bụi cỏ lau + thân trúc mờ khi đứng trong bụi
 * - Lửa trại ở 10 bãi quái + vòng đá ~5m ở 2 hang boss
 */
export function createTamLoArena(
  textures: ArenaTextureSet,
  _sunDirection: THREE.Vector3
): TamLoArenaHandle {
  const group = new THREE.Group();
  group.name = 'tam-lo-arena';

  const fog = createTamLoFogController();
  const occlusion = createTamLoOcclusionController();
  const terrainMasks = createTamLoTerrainMasks();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  let disposed = false;
  const disposers: Array<() => void> = [];

  const placeholderMacro = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  placeholderMacro.colorSpace = THREE.SRGBColorSpace;
  placeholderMacro.needsUpdate = true;
  ownedTextures.push(placeholderMacro);

  // 1. Mặt đất 160x160m theo lưới DataTexture 1280x1280 + macro map-art + 5 texture chi tiết lặp mỗi 4m
  const arenaSize = TAM_LO_ARENA_HALF_SIZE * 2;
  const groundGeo = new THREE.PlaneGeometry(arenaSize, arenaSize, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);

  const groundMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: textures.snow.normalMap,
    normalScale: 0.22,
    aoMap: null,
    color: 0xffffff,
    repeat: [40, 40],
    rimStrength: 0,
    specularStrength: 0.03,
    shininess: 18,
  });

  const terrainUniforms = {
    uTerrainMaskTex: { value: terrainMasks.maskTex },
    uTerrainSubTex: { value: terrainMasks.subMaskTex },
    uMacroTint: { value: placeholderMacro as THREE.Texture },
    uMacroTintReady: { value: 0.0 },
    uTexPlaza: { value: textures.stone.map as THREE.Texture },
    uHasPlaza: { value: 0.0 },
    // Task 32/33a: 7 crisp 1024px repeating textures as PRIMARY albedo (loaded lazily; missing one falls back to base color).
    uDetCo: { value: placeholderMacro as THREE.Texture },
    uDetRung: { value: placeholderMacro as THREE.Texture },
    uDetDuong: { value: placeholderMacro as THREE.Texture },
    uDetDaLat: { value: placeholderMacro as THREE.Texture },
    uDetVachDa: { value: placeholderMacro as THREE.Texture },
    uDetSoiSuoi: { value: placeholderMacro as THREE.Texture },
    uDetBoSuoi: { value: placeholderMacro as THREE.Texture },
    uDetHas: { value: [0, 0, 0, 0, 0, 0, 0] as number[] },
    uDetHasDaLat: { value: 0.0 },
    uDetAvg: { value: TAM_LO_DETAIL_KEYS.map((k) => new THREE.Vector3(...TAM_LO_GROUND_TEX_AVG[k])) },
  };
  groundMat.userData.terrainUniforms = terrainUniforms;
  const groundBaker = createTamLoGroundBaker({
    uTerrainMaskTex: terrainUniforms.uTerrainMaskTex,
    uTerrainSubTex: terrainUniforms.uTerrainSubTex,
    uMacroTint: terrainUniforms.uMacroTint,
    uMacroTintReady: terrainUniforms.uMacroTintReady,
    uTintStrength: { value: TAM_LO_MACRO_TINT_STRENGTH },
    uDetAvg: terrainUniforms.uDetAvg,
  });
  const groundMaps = {
    uGroundA: { value: groundBaker.maps.a },
    uGroundB: { value: groundBaker.maps.b },
    uGroundTint: { value: groundBaker.maps.tint },
    uGroundLite: { value: groundBaker.maps.lite },
  };

  const halfCellUv = (0.5 / TAM_LO_MASK_TEX_SIZE).toFixed(6);
  const maxCellUv = (1.0 - 0.5 / TAM_LO_MASK_TEX_SIZE).toFixed(6);

  // At most 16 pictures per material on phones (and in Direct3D): 3 maps + 7 fine textures + normal, toon ramp, fog, 2 shadows = 15.
  groundMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, groundMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    Object.assign(shader.uniforms, groundMaps, {
      uDetCo: terrainUniforms.uDetCo,
      uDetRung: terrainUniforms.uDetRung,
      uDetDuong: terrainUniforms.uDetDuong,
      uDetDaLat: terrainUniforms.uDetDaLat,
      uDetVachDa: terrainUniforms.uDetVachDa,
      uDetSoiSuoi: terrainUniforms.uDetSoiSuoi,
      uDetBoSuoi: terrainUniforms.uDetBoSuoi,
      uDetHas: terrainUniforms.uDetHas,
      uDetAvg: terrainUniforms.uDetAvg,
    });

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTamLoXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTamLoXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec2 vTamLoXZ;
uniform sampler2D uGroundA;
uniform sampler2D uGroundB;
uniform sampler2D uGroundTint;
uniform sampler2D uGroundLite;
uniform sampler2D uDetCo;
uniform sampler2D uDetRung;
uniform sampler2D uDetDuong;
uniform sampler2D uDetDaLat;
uniform sampler2D uDetVachDa;
uniform sampler2D uDetSoiSuoi;
uniform sampler2D uDetBoSuoi;
uniform float uDetHas[7];
uniform vec3 uDetAvg[7];

// Fine texture at two scales / angles; the baked blend picks one, so its repetition does not show.
// Computers use explicit gradients: otherwise Direct3D reads all seven textures everywhere, whatever the ifs say.
// Phones keep the ifs by themselves, and explicit gradients are slow there.
#ifdef TL_GRAD
#define tlRead( t, uv, d, s ) textureGrad( t, uv, d.xy * s, d.zw * s ).rgb
#else
#define tlRead( t, uv, d, s ) texture( t, uv ).rgb
#endif
vec3 tlOrganic(sampler2D t, vec2 p, vec2 r, vec4 dp, vec4 dr, float scaleA, float scaleB, float k) {
  vec3 c = vec3(0.0);
  if (k < 0.996) c += tlRead(t, p * scaleA, dp, scaleA) * (1.0 - k);
  if (k > 0.004) c += tlRead(t, (r * scaleB + vec2(0.37, 0.71)), dr, scaleB) * k;
  return c;
}
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
#ifdef TL_LITE
{
  // Two reads instead of up to a dozen: the finished colour, and the grain of the one texture that prevails here.
  vec2 p = vTamLoXZ;
  vec4 lite = texture2D(uGroundLite, (p.yx + 80.0) / 160.0);
  vec2 g0 = p * 0.2083;
  vec2 g2 = p * 0.1923;
  vec2 g3 = p * 0.277778;
  vec3 grain = vec3(1.0);
  if (lite.a > 0.83) { if (uDetHas[3] > 0.5) grain = texture(uDetDaLat, g3).rgb / uDetAvg[3]; }
  else if (lite.a > 0.5) { if (uDetHas[5] > 0.5) grain = texture(uDetSoiSuoi, g3).rgb / uDetAvg[5]; }
  else if (lite.a > 0.17) { if (uDetHas[2] > 0.5) grain = texture(uDetDuong, g2).rgb / uDetAvg[2]; }
  else if (uDetHas[0] > 0.5) grain = texture(uDetCo, g0).rgb / uDetAvg[0];
  diffuseColor.rgb = lite.rgb * lite.rgb * grain;
}
#else
{
  vec2 p = vTamLoXZ;
  vec2 r = vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y);
  vec4 dp = vec4(dFdx(p), dFdy(p));
  vec4 dr = vec4(dFdx(r), dFdy(r));
  vec2 mapUv = (p.yx + 80.0) / 160.0;
  vec4 wA = texture2D(uGroundA, mapUv);
  vec4 wB = texture2D(uGroundB, mapUv);
  vec3 col = vec3(0.0);
  if (wA.r > 0.004) col += (uDetHas[0] > 0.5 ? tlOrganic(uDetCo, p, r, dp, dr, 0.2083, 0.1471, wB.a) : uDetAvg[0]) * wA.r;
  if (wA.g > 0.004) col += (uDetHas[1] > 0.5 ? tlOrganic(uDetRung, p, r, dp, dr, 0.2174, 0.1538, wB.a) : uDetAvg[1]) * wA.g;
  if (wA.b > 0.004) col += (uDetHas[2] > 0.5 ? tlOrganic(uDetDuong, p, r, dp, dr, 0.1923, 0.1351, wB.a) : uDetAvg[2]) * vec3(0.76, 0.78, 0.80) * wA.b;
  if (wB.r > 0.004) col += (uDetHas[3] > 0.5 ? tlRead(uDetDaLat, p * 0.277778, dp, 0.277778) : uDetAvg[3]) * wB.r;
  if (wA.a > 0.004) col += (uDetHas[4] > 0.5 ? tlOrganic(uDetVachDa, p, r, dp, dr, 0.2000, 0.1408, wB.a) : uDetAvg[4]) * 0.78 * wA.a;
  if (wB.b > 0.004) col += (uDetHas[5] > 0.5 ? tlOrganic(uDetSoiSuoi, p, r, dp, dr, 0.2778, 0.1923, wB.a) : uDetAvg[5]) * vec3(0.74, 0.84, 0.82) * wB.b;
  if (wB.g > 0.004) col += (uDetHas[6] > 0.5 ? tlOrganic(uDetBoSuoi, p, r, dp, dr, 0.2222, 0.1562, wB.a) : uDetAvg[6]) * vec3(0.84, 0.84, 0.82) * wB.g;
  diffuseColor.rgb = col * texture2D(uGroundTint, mapUv).rgb * ${TAM_LO_GROUND_TINT_RANGE.toFixed(1)};
}
#endif
`
      );
  };
  if (getMemoryTier() === 'full') groundMat.defines = { ...groundMat.defines, TL_GRAD: '' };
  groundMat.customProgramCacheKey = () => 'tam-lo-ground-v12';
  attachTamLoFogToMaterial(groundMat, fog.uniforms, 'ground');

  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.name = 'tam-lo-ground';
  groundMesh.renderOrder = 1; // after what stands on it
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  geometries.push(groundGeo);
  materials.push(groundMat);

  // 1b. Sân căn cứ nâng cao (0.6m) + vách kè đá quanh mép + bậc tam cấp bo cạnh 3 bậc + gờ chặn 2 bên
  const baseSpec = getTamLoBaseGeometrySpec();
  const plazaTopGeos: THREE.BufferGeometry[] = [];
  for (const poly of [baseSpec.bluePoly, baseSpec.redPoly]) {
    const shape = new THREE.Shape(poly.map((v) => new THREE.Vector2(v.x, -v.z)));
    const pGeo = new THREE.ShapeGeometry(shape);
    pGeo.rotateX(-Math.PI / 2);
    transformGeometry(pGeo, { y: TAM_LO_BASE_ELEVATION });
    plazaTopGeos.push(pGeo);
  }
  const raisedPlazaGeo = mergeNormalized(plazaTopGeos);
  for (const pg of plazaTopGeos) pg.dispose();
  const raisedPlazaMesh = new THREE.Mesh(raisedPlazaGeo, groundMat);
  raisedPlazaMesh.name = 'tam-lo-raised-plazas';
  raisedPlazaMesh.renderOrder = 1;
  raisedPlazaMesh.receiveShadow = true;
  group.add(raisedPlazaMesh);
  geometries.push(raisedPlazaGeo);

  const stoneBaseParts: THREE.BufferGeometry[] = [];
  const addOrientedQuadGeo = (
    positions: number[],
    normals: number[],
    uvs: number[],
    colors: number[],
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    targetNorm: [number, number, number],
    shade: number,
  ): void => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const dot = cx * targetNorm[0] + cy * targetNorm[1] + cz * targetNorm[2];
    const verts = dot >= 0 ? [p0, p1, p2, p0, p2, p3] : [p0, p2, p1, p0, p3, p2];
    for (const v of verts) {
      positions.push(v[0], v[1], v[2]);
      normals.push(targetNorm[0], targetNorm[1], targetNorm[2]);
      uvs.push(v[0] * 0.25, v[2] * 0.25);
      colors.push(shade, shade, shade);
    }
  };
  const addOrientedTriGeo = (
    positions: number[],
    normals: number[],
    uvs: number[],
    colors: number[],
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    targetNorm: [number, number, number],
    shade: number,
  ): void => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const dot = cx * targetNorm[0] + cy * targetNorm[1] + cz * targetNorm[2];
    const verts = dot >= 0 ? [p0, p1, p2] : [p0, p2, p1];
    for (const v of verts) {
      positions.push(v[0], v[1], v[2]);
      normals.push(targetNorm[0], targetNorm[1], targetNorm[2]);
      uvs.push(v[0] * 0.25, v[2] * 0.25);
      colors.push(shade, shade, shade);
    }
  };

  // Flush 0.6m vertical stone retaining wall along base outline edges (zero outward protrusion beyond outline)
  {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const yBot = -0.02;
    const yTop = TAM_LO_BASE_ELEVATION + 0.008;
    for (const wall of baseSpec.retainingWalls) {
      const aOut = wall.start;
      const bOut = wall.end;
      const aIn = wall.startInner;
      const bIn = wall.endInner;
      // Top coping shelf (inward from outline)
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [aOut.x, yTop, aOut.z], [bOut.x, yTop, bOut.z], [bIn.x, yTop, bIn.z], [aIn.x, yTop, aIn.z],
        [0, 1, 0], 0.98,
      );
      // Sheer vertical 0.6m outer cliff face flush on TAM_LO_BASE_OUTLINES
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [aOut.x, yTop, aOut.z], [bOut.x, yTop, bOut.z], [bOut.x, yBot, bOut.z], [aOut.x, yBot, aOut.z],
        [wall.normal.x, 0, wall.normal.z], 0.89,
      );
      // Inner side skirt + end caps so closed from any angle
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [aIn.x, yTop, aIn.z], [bIn.x, yTop, bIn.z], [bIn.x, yBot, bIn.z], [aIn.x, yBot, aIn.z],
        [-wall.normal.x, 0, -wall.normal.z], 0.85,
      );
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [aOut.x, yTop, aOut.z], [aIn.x, yTop, aIn.z], [aIn.x, yBot, aIn.z], [aOut.x, yBot, aOut.z],
        [-wall.tangent.x, 0, -wall.tangent.z], 0.85,
      );
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [bOut.x, yTop, bOut.z], [bIn.x, yTop, bIn.z], [bIn.x, yBot, bIn.z], [bOut.x, yBot, bOut.z],
        [wall.tangent.x, 0, wall.tangent.z], 0.85,
      );
    }
    const retGeo = new THREE.BufferGeometry();
    retGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    retGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    retGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    retGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    stoneBaseParts.push(retGeo);
  }

  // Curved D-shaped 4-step crescent stair fans (32 arc segments >= 24) matching baseShape.ts exactly
  {
    const ARC_SEGS = 32;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    for (const ex of baseSpec.exits) {
      const chordDx = ex.e2.x - ex.e1.x;
      const chordDz = ex.e2.z - ex.e1.z;
      const hStep1 = (TAM_LO_BASE_ELEVATION * ex.steps) / (ex.steps + 1);
      // Chord riser dropping from 0.608 plaza down to step 1 (0.48)
      addOrientedQuadGeo(
        positions, normals, uvs, colors,
        [ex.e1.x, TAM_LO_BASE_ELEVATION + 0.008, ex.e1.z],
        [ex.e2.x, TAM_LO_BASE_ELEVATION + 0.008, ex.e2.z],
        [ex.e2.x, hStep1 - 0.02, ex.e2.z],
        [ex.e1.x, hStep1 - 0.02, ex.e1.z],
        [ex.out.x, 0, ex.out.z], 0.90,
      );

      for (let k = 1; k <= ex.steps; k += 1) {
        const sInner = (ex.sagitta * (k - 1)) / ex.steps;
        const sOuter = (ex.sagitta * k) / ex.steps;
        const hTop = (TAM_LO_BASE_ELEVATION * (ex.steps - k + 1)) / (ex.steps + 1);
        const hBot =
          k < ex.steps
            ? (TAM_LO_BASE_ELEVATION * (ex.steps - k)) / (ex.steps + 1) - 0.02
            : -0.02;
        // Synchronized with plaza floor brightness (<= 8% delta) while keeping risers <= 15% darker than treads.
        const treadShade = 0.99 - (k - 1) * 0.01;
        const riserShade = 0.90 - (k - 1) * 0.01;

        for (let i = 0; i < ARC_SEGS; i += 1) {
          const t0 = i / ARC_SEGS;
          const t1 = (i + 1) / ARC_SEGS;
          const bI0 = tamLoArcBulge(ex, sInner, t0);
          const bO0 = tamLoArcBulge(ex, sOuter, t0);
          const bI1 = tamLoArcBulge(ex, sInner, t1);
          const bO1 = tamLoArcBulge(ex, sOuter, t1);

          const c0x = ex.e1.x + chordDx * t0;
          const c0z = ex.e1.z + chordDz * t0;
          const c1x = ex.e1.x + chordDx * t1;
          const c1z = ex.e1.z + chordDz * t1;

          const i0: [number, number, number] = [c0x + ex.out.x * bI0, hTop, c0z + ex.out.z * bI0];
          const o0: [number, number, number] = [c0x + ex.out.x * bO0, hTop, c0z + ex.out.z * bO0];
          const o1: [number, number, number] = [c1x + ex.out.x * bO1, hTop, c1z + ex.out.z * bO1];
          const i1: [number, number, number] = [c1x + ex.out.x * bI1, hTop, c1z + ex.out.z * bI1];

          // Top crescent strip (pinches into a single triangle at chord endpoints e1, e2)
          if (i === 0) {
            addOrientedTriGeo(positions, normals, uvs, colors, i0, o1, i1, [0, 1, 0], treadShade);
          } else if (i === ARC_SEGS - 1) {
            addOrientedTriGeo(positions, normals, uvs, colors, i0, o0, o1, [0, 1, 0], treadShade);
          } else {
            addOrientedQuadGeo(positions, normals, uvs, colors, i0, o0, o1, i1, [0, 1, 0], treadShade);
          }

          // Vertical outer arc riser face
          const segDx = o1[0] - o0[0];
          const segDz = o1[2] - o0[2];
          const segL = Math.hypot(segDx, segDz) || 1;
          let rnx = segDz / segL;
          let rnz = -segDx / segL;
          if (rnx * ex.out.x + rnz * ex.out.z < 0) {
            rnx = -rnx;
            rnz = -rnz;
          }
          addOrientedQuadGeo(
            positions, normals, uvs, colors,
            o0, o1, [o1[0], hBot, o1[2]], [o0[0], hBot, o0[2]],
            [rnx, 0, rnz], riserShade,
          );
        }
      }
    }
    const stairGeo = new THREE.BufferGeometry();
    stairGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    stairGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    stairGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    stairGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    stoneBaseParts.push(stairGeo);
  }

  const stoneBaseGeo = mergeNormalized(stoneBaseParts);
  for (const part of stoneBaseParts) part.dispose();
  const stoneMasonryMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: textures.snow.normalMap,
    normalScale: 0.6,
    aoMap: null,
    color: 0xffffff,
    vertexColors: true,
    rimStrength: 0,
    specularStrength: 0.03,
    shininess: 18,
  });
  stoneMasonryMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, stoneMasonryMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.uniforms.uTexPlaza = terrainUniforms.uTexPlaza;
    shader.uniforms.uHasPlaza = terrainUniforms.uHasPlaza;
    shader.uniforms.uDetDaLat = terrainUniforms.uDetDaLat;
    shader.uniforms.uDetHasDaLat = terrainUniforms.uDetHasDaLat;
    shader.uniforms.uMacroTint = terrainUniforms.uMacroTint;
    shader.uniforms.uMacroTintReady = terrainUniforms.uMacroTintReady;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStoneWPos;\nvarying vec3 vStoneWNorm;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
vStoneWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vStoneWNorm = normalize(mat3(modelMatrix) * objectNormal);
`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec3 vStoneWPos;
varying vec3 vStoneWNorm;
uniform sampler2D uTexPlaza;
uniform float uHasPlaza;
uniform sampler2D uDetDaLat;
uniform float uDetHasDaLat;
uniform sampler2D uMacroTint;
uniform float uMacroTintReady;
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  vec3 normW = normalize(vStoneWNorm);
  vec3 awN = abs(normW);
  vec2 stTan = vec2(normW.z, -normW.x);
  float stTanL = length(stTan);
  float alongStone = stTanL > 0.01 ? dot(vStoneWPos.xz, stTan / stTanL) : vStoneWPos.x + vStoneWPos.z;
  vec2 sUv = awN.y > 0.6
    ? vStoneWPos.xz * 0.277778
    : vec2(alongStone, vStoneWPos.y) * vec2(0.24, 0.40);
  vec3 rawPlaza = texture2D(uTexPlaza, vStoneWPos.xz * 0.25).rgb;
  vec3 plazaFallback = mix(rawPlaza * vec3(0.55, 0.54, 0.49), rawPlaza, uHasPlaza);
  vec3 daLatCol = texture2D(uDetDaLat, sUv).rgb;
  vec3 baseStone = mix(plazaFallback * 1.03, daLatCol * 0.99, uDetHasDaLat);
  vec2 artUv = clamp((vStoneWPos.zx + 80.0) / 160.0, vec2(0.0015), vec2(0.9985));
  vec3 macroLow = texture2D(uMacroTint, artUv).rgb;
  vec3 ratio = clamp(macroLow / vec3(0.20), vec3(0.84), vec3(1.18));
  baseStone *= mix(vec3(1.0), ratio, 0.16 * uMacroTintReady);

  float coordH = alongStone * 1.15;
  float rowIdx = floor(vStoneWPos.y * 3.10);
  float rowF = fract(vStoneWPos.y * 3.10);
  float colU = coordH * 0.68 + mod(rowIdx, 2.0) * 0.5;
  float colF = fract(colU);
  float mortarH = smoothstep(0.0, 0.10, rowF) * smoothstep(1.0, 0.90, rowF);
  float mortarV = smoothstep(0.0, 0.08, colF) * smoothstep(1.0, 0.92, colF);
  float sideMask = 0.88 + 0.12 * (mortarH * mortarV);
  float topMask = 1.0;
  diffuseColor.rgb = baseStone * mix(sideMask, topMask, step(0.6, awN.y));
}
`
      );
  };
  stoneMasonryMat.customProgramCacheKey = () => 'tam-lo-base-stone-v3';
  attachTamLoFogToMaterial(stoneMasonryMat, fog.uniforms, 'base-stone');

  const stoneBaseMesh = new THREE.Mesh(stoneBaseGeo, stoneMasonryMat);
  stoneBaseMesh.name = 'tam-lo-base-retaining-and-stairs';
  stoneBaseMesh.castShadow = true;
  stoneBaseMesh.receiveShadow = true;
  group.add(stoneBaseMesh);
  geometries.push(stoneBaseGeo);
  materials.push(stoneMasonryMat);

  void loadTamLoArenaTexturesAsync({
    isDisposed: () => disposed,
    onMacroLoaded: (tex) => {
      ownedTextures.push(tex);
    },
    onMacroTintLoaded: (tex) => {
      ownedTextures.push(tex);
      terrainUniforms.uMacroTint.value = tex;
      terrainUniforms.uMacroTintReady.value = 1.0;
    },
    onDetailLoaded: (key, tex) => {
      ownedTextures.push(tex);
      const idx = TAM_LO_DETAIL_KEYS.indexOf(key);
      const uni = [
        terrainUniforms.uDetCo,
        terrainUniforms.uDetRung,
        terrainUniforms.uDetDuong,
        terrainUniforms.uDetDaLat,
        terrainUniforms.uDetVachDa,
        terrainUniforms.uDetSoiSuoi,
        terrainUniforms.uDetBoSuoi,
      ][idx];
      if (!uni) return;
      uni.value = tex;
      terrainUniforms.uDetHas.value[idx] = 1;
      if (key === 'daLat') terrainUniforms.uDetHasDaLat.value = 1.0;
    },
  });

  // 2. Nước nông bán trong suốt tại ô class 5, cao +0.05m, gợn nhẹ theo thời gian
  const waterTimeUniform = { value: 0 };
  const waterGeo = buildTamLoWaterGeometry(terrainMasks.maskTex);
  const waterNoiseTex = createTamLoNoiseTexture();
  ownedTextures.push(waterNoiseTex);
  const waterMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: null,
    aoMap: null,
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    rimStrength: 0.06,
    rimColor: 0xa7f3d0,
    specularStrength: 0.22,
    shininess: 36,
    specularColor: 0xdffef8,
  });
  waterMat.depthWrite = false;
  waterMat.userData.waterUniforms = {
    uTerrainMaskTex: { value: terrainMasks.maskTex },
    uTerrainSubTex: { value: terrainMasks.subMaskTex },
    uTamLoWaterTime: waterTimeUniform,
    uTamLoNoiseTex: { value: waterNoiseTex },
  };
  waterMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, waterMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    const wu = waterMat.userData.waterUniforms as {
      uTerrainMaskTex: { value: THREE.DataTexture };
      uTerrainSubTex: { value: THREE.DataTexture };
      uTamLoWaterTime: { value: number };
      uTamLoNoiseTex: { value: THREE.DataTexture };
    };
    shader.uniforms.uTerrainMaskTex = wu.uTerrainMaskTex;
    shader.uniforms.uTerrainSubTex = wu.uTerrainSubTex;
    shader.uniforms.uTamLoWaterTime = wu.uTamLoWaterTime;
    shader.uniforms.uTamLoNoiseTex = wu.uTamLoNoiseTex;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec2 vWaterXZ;
uniform sampler2D uTerrainMaskTex;
uniform sampler2D uTerrainSubTex;
uniform float uTamLoWaterTime;

uniform sampler2D uTamLoNoiseTex;

// Smooth value noise: random numbers on whole units, eased in between by the texture filter.
float tlNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  return texture2D(uTamLoNoiseTex, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0).r;
}
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  vec2 gridUv = clamp((vWaterXZ.yx + 80.0) / 160.0, vec2(${halfCellUv}), vec2(${maxCellUv}));
  float waterMask = texture2D(uTerrainMaskTex, gridUv).b;
  float edgeAlpha = smoothstep(0.28, 0.62, waterMask);
  if (edgeAlpha < 0.01) discard;

  // 21a natural water: depth from the shore field (shallow, light and clear at the edge -> darker mid-river),
  // flowing value-noise ripples scrolled along the river (no repeating oval pattern), sparse varied glints and a
  // broken foam line along the shore.
  float shoreA = texture2D(uTerrainSubTex, gridUv).a;
  float depthM = max(0.0, (shoreA - 0.502) * 6.375);
  float deep = smoothstep(0.15, 2.6, depthM);
  vec2 q = vec2(vWaterXZ.y - vWaterXZ.x, vWaterXZ.x + vWaterXZ.y) * 0.70710678;
  float tt = uTamLoWaterTime;
  float n1 = tlNoise(vec2(q.x * 0.30 - tt * 0.45, q.y * 0.75));
  float n2 = tlNoise(vec2(q.x * 0.85 - tt * 0.95, q.y * 1.60 + 3.1));
  float n3 = tlNoise(vec2(q.x * 2.40 - tt * 1.70, q.y * 3.30 + 7.7));
  float ripple = n1 * 0.5 + n2 * 0.33 + n3 * 0.17;
  float glint = smoothstep(0.72, 0.9, n2 * 0.55 + n3 * 0.45) * smoothstep(0.5, 0.8, n1) * (0.4 + 0.6 * deep);
  float foamBand = smoothstep(0.0, 0.12, depthM) * (1.0 - smoothstep(0.3, 0.75, depthM));
  float foamBreak = smoothstep(0.52, 0.68, tlNoise(vec2(q.x * 0.9 - tt * 0.35, q.y * 0.9)) * 0.7 + n3 * 0.3);
  float foam = foamBand * foamBreak;

  vec3 shallowCol = vec3(0.235, 0.420, 0.370);
  vec3 midCol = vec3(0.120, 0.330, 0.320);
  vec3 deepCol = vec3(0.050, 0.190, 0.205);
  vec3 crestCol = vec3(0.50, 0.74, 0.70);
  vec3 foamCol = vec3(0.70, 0.84, 0.80);
  vec3 waterCol = mix(shallowCol, mix(midCol, deepCol, smoothstep(0.3, 0.8, ripple)), deep);
  waterCol *= 0.92 + 0.16 * ripple;
  waterCol = mix(waterCol, crestCol, glint * 0.5);
  waterCol = mix(waterCol, foamCol, foam * 0.35);

  // The river runs on across the mid lane as a walkable shallow ford: lighter, more see-through water that
  // fades smoothly in/out over ~3m (no hard edge).
  float ford = 1.0 - smoothstep(4.5, 7.5, abs(vWaterXZ.x - vWaterXZ.y) * 0.70710678);
  waterCol = mix(waterCol, shallowCol * 1.08, ford * 0.5);

  diffuseColor.rgb = waterCol;
  diffuseColor.a = clamp((mix(0.34, 0.80, deep) + glint * 0.12 + foam * 0.22) * edgeAlpha, 0.0, 0.86) * (1.0 - 0.3 * ford);
}
`
      );
  };
  waterMat.customProgramCacheKey = () => 'tam-lo-water-v5';
  attachTamLoFogToMaterial(waterMat, fog.uniforms, 'water');

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'tam-lo-water';
  waterMesh.position.y = 0.05;
  waterMesh.renderOrder = 1;
  waterMesh.layers.set(2);
  waterMesh.receiveShadow = true;
  group.add(waterMesh);
  geometries.push(waterGeo);
  materials.push(waterMat);

  // 3. Suối hồi máu & vòng sáng màu đội ở 2 đầu bản đồ
  const fountainDaisGeo = new THREE.CylinderGeometry(8.1, 8.55, 0.14, 24);
  transformGeometry(fountainDaisGeo, { y: 0.05 });
  const fountainOuterRingGeo = new THREE.RingGeometry(7.25, 8.05, 48);
  fountainOuterRingGeo.rotateX(-Math.PI / 2);
  const fountainInnerRingGeo = new THREE.RingGeometry(3.2, 3.65, 36);
  fountainInnerRingGeo.rotateX(-Math.PI / 2);
  const homeRingGeo = new THREE.RingGeometry(3.5, 4.1, 36);
  homeRingGeo.rotateX(-Math.PI / 2);

  const daisMat = createSurfaceMaterial('generic', {
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    aoMap: textures.stone.aoMap,
    color: 0x9ca199,
    repeat: [2, 2],
    rimStrength: 0.05,
    specularStrength: 0.06,
    shininess: 20,
  });
  const blueGlowMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const redGlowMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  attachTamLoFogToMaterial(daisMat, fog.uniforms, 'dais');
  attachTamLoFogToMaterial(blueGlowMat, fog.uniforms, 'glow-blue');
  attachTamLoFogToMaterial(redGlowMat, fog.uniforms, 'glow-red');

  const animatedRings: THREE.MeshBasicMaterial[] = [blueGlowMat, redGlowMat];

  TAM_LO_FOUNTAINS.forEach((f, idx) => {
    const glowMat = idx === 0 ? blueGlowMat : redGlowMat;
    const fy = tamLoGroundHeight(f.x, f.z);
    const dais = new THREE.Mesh(fountainDaisGeo, daisMat);
    dais.position.set(f.x, fy, f.z);
    dais.receiveShadow = true;
    const outerRing = new THREE.Mesh(fountainOuterRingGeo, glowMat);
    outerRing.position.set(f.x, fy + 0.135, f.z);
    const innerRing = new THREE.Mesh(fountainInnerRingGeo, glowMat);
    innerRing.position.set(f.x, fy + 0.14, f.z);

    const h = TAM_LO_HOMES[idx]!;
    const hy = tamLoGroundHeight(h.x, h.z);
    const homeRing = new THREE.Mesh(homeRingGeo, glowMat);
    homeRing.position.set(h.x, hy + 0.04, h.z);

    group.add(dais, outerRing, innerRing, homeRing);
  });

  geometries.push(fountainDaisGeo, fountainOuterRingGeo, fountainInnerRingGeo, homeRingGeo);
  materials.push(daisMat, blueGlowMat, redGlowMat);

  // 4. Vách cây/đá (class 2, 3), viền núi/rừng ngoài lưới, tường căn cứ (class 7), bãi quái & hang boss
  const gridProps = buildTamLoGridProps();
  const dummy = new THREE.Object3D();
  const tempCol = new THREE.Color();
  let totalInstances = 0;

  // 4a. Cây: trộn thông xanh (hình nón hiện có) & cây tán tròn lá đỏ/cam (~25%)
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.29, 2.25, 7);
  transformGeometry(trunkGeo, { y: 1.125 });
  const trunkMat = createSurfaceMaterial('generic', {
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    color: 0x62432c,
    rimStrength: 0,
    specularStrength: 0,
  });
  attachTamLoFogToMaterial(trunkMat, fog.uniforms, 'trunk');
  attachTamLoOcclusionToMaterial(trunkMat, occlusion.uniforms, 'trunk');

  const pineGeo = buildTamLoPineGeometry();

  const pineMat = createSurfaceMaterial('generic', {
    map: textures.pine.map,
    normalMap: textures.pine.normalMap,
    color: 0xffffff,
    vertexColors: true,
    normalScale: 0.3,
    rimStrength: 0.06,
    specularStrength: 0,
  });
  attachTamLoFogToMaterial(pineMat, fog.uniforms, 'pine');
  attachTamLoOcclusionToMaterial(pineMat, occlusion.uniforms, 'pine');

  const autumnGeo = buildTamLoAutumnCrownGeometry();
  const autumnMat = createSurfaceMaterial('generic', {
    map: textures.snow.map,
    normalMap: textures.pine.normalMap,
    color: 0xffffff,
    vertexColors: true,
    normalScale: 0.35,
    rimStrength: 0.09,
    specularStrength: 0.02,
  });
  attachTamLoFogToMaterial(autumnMat, fog.uniforms, 'autumn');
  attachTamLoOcclusionToMaterial(autumnMat, occlusion.uniforms, 'autumn');

  const pineTrees = gridProps.trees.filter((t) => !t.isAutumn);
  const autumnTrees = gridProps.trees.filter((t) => t.isAutumn);

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, gridProps.trees.length));
  trunkInst.name = 'tam-lo-tree-trunks';
  trunkInst.count = gridProps.trees.length;
  trunkInst.receiveShadow = true;
  trunkInst.castShadow = true;

  const pineInst = new THREE.InstancedMesh(pineGeo, pineMat, Math.max(1, pineTrees.length));
  pineInst.name = 'tam-lo-pines';
  pineInst.count = pineTrees.length;
  pineInst.receiveShadow = true;
  pineInst.castShadow = true;

  const autumnInst = new THREE.InstancedMesh(autumnGeo, autumnMat, Math.max(1, autumnTrees.length));
  autumnInst.name = 'tam-lo-autumn-trees';
  autumnInst.count = autumnTrees.length;
  autumnInst.receiveShadow = true;
  autumnInst.castShadow = true;

  let pineIdx = 0;
  let autumnIdx = 0;
  for (let i = 0; i < gridProps.trees.length; i += 1) {
    const tr = gridProps.trees[i]!;
    const trunkScale = Math.max(0.5, tr.canopyRadius / 1.4);
    dummy.position.set(tr.x, tamLoGroundHeight(tr.x, tr.z), tr.z);
    dummy.rotation.set(0, tr.ry, 0);
    dummy.scale.set(trunkScale, tr.heightScale, trunkScale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    if (!tr.isAutumn) {
      // canopyRadius is the real horizontal radius of the mesh (21a: canopy overhang over walkable ground <= 0.3m)
      const pineSx = tr.canopyRadius / TAM_LO_PINE_CROWN_RADIUS;
      dummy.scale.set(pineSx, tr.heightScale, pineSx);
      dummy.updateMatrix();
      pineInst.setMatrixAt(pineIdx, dummy.matrix);
      pineInst.setColorAt(pineIdx, tempCol.setHex(tr.tintHex));
      pineIdx += 1;
    } else {
      const autumnSx = tr.canopyRadius / TAM_LO_AUTUMN_CROWN_RADIUS;
      dummy.scale.set(autumnSx, tr.heightScale, autumnSx);
      dummy.updateMatrix();
      autumnInst.setMatrixAt(autumnIdx, dummy.matrix);
      autumnInst.setColorAt(autumnIdx, tempCol.setHex(tr.tintHex));
      autumnIdx += 1;
    }
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  pineInst.instanceMatrix.needsUpdate = true;
  if (pineInst.instanceColor) pineInst.instanceColor.needsUpdate = true;
  autumnInst.instanceMatrix.needsUpdate = true;
  if (autumnInst.instanceColor) autumnInst.instanceColor.needsUpdate = true;

  group.add(trunkInst, pineInst, autumnInst);
  geometries.push(trunkGeo, pineGeo, autumnGeo);
  materials.push(trunkMat, pineMat, autumnMat);
  totalInstances += trunkInst.count + pineInst.count + autumnInst.count;
  const codeTreeInstances = trunkInst.count + pineInst.count + autumnInst.count;

  const touchScenery = getMemoryTier() !== 'full';
  let treeImpostorAtlas: TamLoTreeImpostorAtlas | null = null;
  // 4a'. Task 32: once the six tree models are loaded (one swap, no flicker) they replace the code-built trees above,
  // which stay as the fallback when the models cannot be loaded. Same placements, canopy radii and height scale.
  void loadTamLoTreeModels().then((models) => {
    if (!models || disposed) return;
    const kindOf = (tr: (typeof gridProps.trees)[number]): TamLoTreeKind => {
      const h = tamLoTreeHash(tr.x, tr.z, 7);
      if (!tr.isBorder && tamLoRiverSignedDistance(tr.x, tr.z) < 6) return 'lieu';
      if (tr.isAutumn) return h < 0.5 ? 'phongDo' : 'nganHanh';
      return h < 0.6 ? 'thong' : 'thongNon';
    };
    const specs: TamLoTreeInstance[] = gridProps.trees.map((tr) => ({
      kind: kindOf(tr),
      x: tr.x,
      y: tamLoGroundHeight(tr.x, tr.z),
      z: tr.z,
      ry: tr.ry,
      radius: tr.canopyRadius,
      heightScale: tr.heightScale,
      tint: tamLoTreeTint(tr.x, tr.z),
    }));
    const kindMats = {} as Record<TamLoTreeKind, THREE.Material[]>;
    const kindOccMats = {} as Record<TamLoTreeKind, THREE.Material[]>;
    for (const k of TAM_LO_TREE_KINDS) {
      const model = models[k];
      const maps = model.lods ? [model.map, model.lods[0].map, model.lods[1].map] : [model.map];
      const solidList: THREE.Material[] = [];
      const occList: THREE.Material[] = [];
      for (const map of maps) {
        const m = touchScenery
          ? createVertexLitSceneryMaterial({ map, color: 0xffffff, rimStrength: 0.05, specularStrength: 0, cacheTag: 'tree-solid' })
          : createSurfaceMaterial('generic', {
              map,
              normalMap: null,
              color: 0xffffff,
              rimStrength: 0.05,
              specularStrength: 0,
            });
        attachTamLoFogToMaterial(m, fog.uniforms, 'tree-solid');
        solidList.push(m);
        materials.push(m);

        const mOcc = touchScenery
          ? createVertexLitSceneryMaterial({ map, color: 0xffffff, rimStrength: 0.05, specularStrength: 0, cacheTag: 'tree-occ' })
          : createSurfaceMaterial('generic', {
              map,
              normalMap: null,
              color: 0xffffff,
              rimStrength: 0.05,
              specularStrength: 0,
            });
        attachTamLoFogToMaterial(mOcc, fog.uniforms, 'tree-occ');
        attachTamLoOcclusionToMaterial(mOcc, occlusion.uniforms, 'tree-occ');
        occList.push(mOcc);
        materials.push(mOcc);
      }
      kindMats[k] = solidList;
      kindOccMats[k] = occList;
    }
    const treeShadowMat = new THREE.MeshBasicMaterial();
    treeShadowMat.userData._tamLoFogAttached = true;
    materials.push(treeShadowMat);

    const atlasLease = touchScenery ? acquireTamLoTreeImpostorAtlas(models) : null;
    if (atlasLease) {
      treeImpostorAtlas = atlasLease.atlas;
      disposers.push(() => {
        if (treeImpostorAtlas === atlasLease.atlas) treeImpostorAtlas = null;
        atlasLease.release();
      });
    }

    const field = createTamLoTreeField(models, specs, kindMats, 'tam-lo-tree', {
      occlusionMaterials: kindOccMats,
      occlusionUniforms: occlusion.uniforms,
      shadowMaterial: treeShadowMat,
      thresholds: touchScenery ? getTamLoTouchTreeThresholds() : undefined,
      impostorAtlas: atlasLease?.atlas,
      impostorDist: TAM_LO_TREE_IMPOSTOR_DIST,
      impostorFogUniforms: fog.uniforms,
    });
    group.remove(trunkInst, pineInst, autumnInst);
    trunkInst.dispose();
    pineInst.dispose();
    autumnInst.dispose();
    group.add(field.group);
    refreshStillShadows();
    disposers.push(() => field.dispose());
    group.userData.tamLoTreeField = field;
    group.userData.tamLoInstanceCount = (group.userData.tamLoInstanceCount as number) - codeTreeInstances + field.instanceCount;
    group.userData.tamLoTreeModelsReady = true;
  });

  // 4b. Đá góc cạnh xám (class 2 + vách núi viền ngoài): triplanar thế giới + trung hoà sắc xám đá
  const rockGeo = buildTamLoBoulderGeometry();
  const buildRockMaterial = (withOcclusion: boolean, fogTag: string): THREE.MeshToonMaterial => {
    if (touchScenery) {
      const mat = createVertexLitSceneryMaterial({
        map: textures.carvedStone.map,
        color: 0xffffff,
        vertexColors: true,
        rimStrength: 0.06,
        specularStrength: 0.04,
        shininess: 18,
        rockTriplanarMajorAxis: true,
        cacheTag: withOcclusion ? 'rocks-occ' : 'rocks-solid',
      });
      attachTamLoFogToMaterial(mat, fog.uniforms, fogTag);
      if (withOcclusion) attachTamLoOcclusionToMaterial(mat, occlusion.uniforms, 'rocks');
      return mat;
    }
    const mat = createSurfaceMaterial('generic', {
      map: textures.carvedStone.map,
      color: 0xffffff,
      vertexColors: true,
      rimStrength: 0.06,
      specularStrength: 0.04,
      shininess: 18,
    });
    mat.onBeforeCompile = (shader) => {
      patchSurfaceToonShader(shader, mat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRockWPos;\nvarying vec3 vRockWNorm;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
#include <begin_vertex>
#ifdef USE_INSTANCING
  vec4 rW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vRockWPos = rW.xyz;
  vRockWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vec4 rW = modelMatrix * vec4(transformed, 1.0);
  vRockWPos = rW.xyz;
  vRockWNorm = normalize(mat3(modelMatrix) * objectNormal);
#endif
`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRockWPos;\nvarying vec3 vRockWNorm;')
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
#ifdef USE_MAP
  vec3 nW = abs(normalize(vRockWNorm));
  vec3 tw = pow(nW, vec3(4.0));
  tw /= max(0.0001, tw.x + tw.y + tw.z);
  vec3 sX = texture2D(map, vRockWPos.zy * 0.42).rgb;
  vec3 sY = texture2D(map, vRockWPos.xz * 0.42).rgb;
  vec3 sZ = texture2D(map, vRockWPos.xy * 0.42).rgb;
  vec3 tri = sX * tw.x + sY * tw.y + sZ * tw.z;
  float grainL = dot(tri, vec3(0.30, 0.59, 0.11));
  float rockTone = mix(0.76, 1.18, smoothstep(0.28, 0.72, grainL));
  // Neutral slate-grey shift to counter warm sunlight and WarmColorGrade
  diffuseColor.rgb *= vec3(0.84, 0.89, 0.96) * rockTone;
#endif
`
        );
    };
    mat.customProgramCacheKey = () => 'tam-lo-rock-v2';
    attachTamLoFogToMaterial(mat, fog.uniforms, fogTag);
    if (withOcclusion) attachTamLoOcclusionToMaterial(mat, occlusion.uniforms, 'rocks');
    return mat;
  };
  const rockMat = buildRockMaterial(true, 'rocks');
  const rockSolidMat = buildRockMaterial(false, 'rocks-solid');

  // Task 51a: same frustum-culled, front-to-back, occlusion-split instanced field for rocks on desktop & touch.
  // `rockMat` stays unchanged for camp stones, boss pit stones, and shore pebbles.
  if (!rockGeo.boundingSphere) rockGeo.computeBoundingSphere();
  const rockBs = rockGeo.boundingSphere!;
  const rockCount = gridProps.rocks.length;
  const rockKindIdx = new Uint8Array(rockCount);
  const rockMats = new Float32Array(rockCount * 16);
  const rockCols = new Float32Array(rockCount * 3);
  const rockSpheres = new Float32Array(rockCount * 4);
  const rockSphereTmp = new THREE.Vector3();
  for (let i = 0; i < rockCount; i += 1) {
    const rk = gridProps.rocks[i]!;
    dummy.position.set(rk.x, tamLoGroundHeight(rk.x, rk.z) - 0.04, rk.z);
    dummy.rotation.set(rk.rx, rk.ry, rk.rz);
    dummy.scale.set(rk.radiusXZ, rk.height, rk.radiusXZ);
    dummy.updateMatrix();
    dummy.matrix.toArray(rockMats, i * 16);
    tempCol.setHex(rk.tintHex);
    rockCols[i * 3] = tempCol.r;
    rockCols[i * 3 + 1] = tempCol.g;
    rockCols[i * 3 + 2] = tempCol.b;
    rockSphereTmp.copy(rockBs.center).applyMatrix4(dummy.matrix);
    rockSpheres[i * 4] = rockSphereTmp.x;
    rockSpheres[i * 4 + 1] = rockSphereTmp.y;
    rockSpheres[i * 4 + 2] = rockSphereTmp.z;
    rockSpheres[i * 4 + 3] = rockBs.radius * Math.max(rk.radiusXZ, rk.height) * 1.05;
  }

  const buildRockLod2Geometry = (): THREE.BufferGeometry => {
    // 20-triangle perturbed faceted icosahedron matching buildTamLoBoulderGeometry()'s silhouette for touch > 45 m.
    const g = new THREE.IcosahedronGeometry(1.0, 0);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const h1 = Math.sin(x * 5.3 + y * 3.1 + z * 4.7);
      const h2 = Math.cos(x * 2.9 - y * 6.1 + z * 3.7);
      const taper = y > 0 ? 1.0 - y * 0.24 : 1.0;
      const facXZ = (0.86 + 0.24 * h1 + 0.10 * h2) * taper;
      const ny = y < -0.08 ? -0.08 + (y + 0.08) * 0.14 : y * (0.94 + 0.14 * h2);
      pos.setXYZ(i, x * facXZ, (ny + 0.20) / 1.24, z * facXZ);
    }
    g.computeVertexNormals();
    applyVertexAO(
      g,
      (_x, y, _z, _nx, ny) => 0.56 + 0.28 * Math.min(1, Math.max(0, y)) + 0.16 * Math.max(0, ny),
    );
    if (rockGeo.boundingSphere) g.boundingSphere = rockGeo.boundingSphere.clone();
    if (rockGeo.boundingBox) g.boundingBox = rockGeo.boundingBox.clone();
    geometries.push(g);
    return g;
  };

  const rockLod2 = touchScenery ? buildRockLod2Geometry() : null;

  const loadRockLods = async (): Promise<readonly (readonly THREE.BufferGeometry[])[] | null> => {
    try {
      await ensureSimplifierReady();
      if (disposed || !MeshoptSimplifier.supported) return rockLod2 ? [[rockGeo, rockGeo, rockLod2]] : null;
      const posOnly = new THREE.BufferGeometry();
      posOnly.setAttribute('position', rockGeo.getAttribute('position').clone());
      const merged = mergeVertices(posOnly);
      posOnly.dispose();
      if (!merged.index) {
        merged.dispose();
        return rockLod2 ? [[rockGeo, rockGeo, rockLod2]] : null;
      }
      const bp = Float32Array.from(merged.getAttribute('position').array as ArrayLike<number>);
      const bi = Uint32Array.from(merged.index.array as ArrayLike<number>);
      merged.dispose();
      const [simp] = MeshoptSimplifier.simplify(bi, bp, 3, 36 * 3, 0.5, ['Permissive']);
      if (simp.length < 9 || simp.length >= bi.length) return rockLod2 ? [[rockGeo, rockGeo, rockLod2]] : null;
      // Expand back to unindexed triangles so faceted normals and vertex AO match the 80-tri boulder.
      const flatPos = new Float32Array(simp.length * 3);
      for (let i = 0; i < simp.length; i += 1) {
        const vi = simp[i]! * 3;
        flatPos[i * 3] = bp[vi]!;
        flatPos[i * 3 + 1] = bp[vi + 1]!;
        flatPos[i * 3 + 2] = bp[vi + 2]!;
      }
      const lod1 = new THREE.BufferGeometry();
      lod1.setAttribute('position', new THREE.BufferAttribute(flatPos, 3));
      lod1.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(simp.length * 2), 2));
      lod1.computeVertexNormals();
      applyVertexAO(
        lod1,
        (_x, y, _z, _nx, ny) => 0.56 + 0.28 * Math.min(1, Math.max(0, y)) + 0.16 * Math.max(0, ny),
      );
      if (rockGeo.boundingSphere) lod1.boundingSphere = rockGeo.boundingSphere.clone();
      if (rockGeo.boundingBox) lod1.boundingBox = rockGeo.boundingBox.clone();
      geometries.push(lod1);
      return rockLod2 ? [[rockGeo, lod1, rockLod2]] : [[rockGeo, lod1]];
    } catch {
      return rockLod2 ? [[rockGeo, rockGeo, rockLod2]] : null;
    }
  };

  const rockField = createTamLoInstancedField({
    name: 'tam-lo-rocks',
    kinds: ['rock'],
    baseGeometries: [rockGeo],
    solidMaterials: [[rockSolidMat]],
    occlusionMaterials: [[rockMat]],
    occlusionUniforms: occlusion.uniforms,
    kindIdx: rockKindIdx,
    mats: rockMats,
    cols: rockCols,
    spheres: rockSpheres,
    thresholds: touchScenery ? { d1: 16, d2: 45 } : getTamLoRockLodThresholds(false),
    maxLevels: touchScenery ? 3 : 2,
    casterMode: 'single-exact',
    shadowMaterial: rockMat,
    loadLods: loadRockLods,
    shadowLodIndex: -1,
  });
  group.add(rockField.group);
  disposers.push(() => rockField.dispose());
  totalInstances += rockField.instanceCount;
  geometries.push(rockGeo);
  materials.push(rockMat, rockSolidMat);

  // 4c. Tường căn cứ (class 7): tường gạch đá xám ~1.4m, gờ đỉnh rộng >= 10%, cột vuông mỗi ~4m
  const baseWallGeo = buildBaseWallBlockGeometry();
  const wallPillarGeo = buildWallPillarGeometry();
  const baseWallMat = createSurfaceMaterial('generic', {
    map: null,
    normalMap: textures.snow.normalMap,
    normalScale: 0.6,
    aoMap: null,
    color: 0xffffff,
    vertexColors: true,
    rimStrength: 0.02,
    specularStrength: 0.03,
    shininess: 18,
  });
  baseWallMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, baseWallMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
    shader.uniforms.uTexPlaza = terrainUniforms.uTexPlaza;
    shader.uniforms.uHasPlaza = terrainUniforms.uHasPlaza;
    shader.uniforms.uDetDaLat = terrainUniforms.uDetDaLat;
    shader.uniforms.uDetHasDaLat = terrainUniforms.uDetHasDaLat;
    shader.uniforms.uMacroTint = terrainUniforms.uMacroTint;
    shader.uniforms.uMacroTintReady = terrainUniforms.uMacroTintReady;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallWPos;\nvarying vec3 vWallWNorm;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
#ifdef USE_INSTANCING
  vec4 wPos = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vWallWPos = wPos.xyz;
  vWallWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vec4 wPos = modelMatrix * vec4(transformed, 1.0);
  vWallWPos = wPos.xyz;
  vWallWNorm = normalize(mat3(modelMatrix) * objectNormal);
#endif
`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
varying vec3 vWallWPos;
varying vec3 vWallWNorm;
uniform sampler2D uTexPlaza;
uniform float uHasPlaza;
uniform sampler2D uDetDaLat;
uniform float uDetHasDaLat;
uniform sampler2D uMacroTint;
uniform float uMacroTintReady;
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  vec3 wNorm = normalize(vWallWNorm);
  vec3 awN = abs(wNorm);
  vec2 wallTan = vec2(wNorm.z, -wNorm.x);
  float wallTanL = length(wallTan);
  float alongWall = wallTanL > 0.01 ? dot(vWallWPos.xz, wallTan / wallTanL) : vWallWPos.x + vWallWPos.z;
  vec2 wUv = awN.y > 0.6
    ? vWallWPos.xz * 0.277778
    : vec2(alongWall, vWallWPos.y) * vec2(0.20, 0.34);
  vec3 rawPlaza = texture2D(uTexPlaza, vWallWPos.xz * 0.25).rgb;
  vec3 plazaFallback = mix(rawPlaza * vec3(0.55, 0.54, 0.49), rawPlaza, uHasPlaza);
  vec3 daLatCol = texture2D(uDetDaLat, wUv).rgb;
  vec3 baseStone = mix(plazaFallback, daLatCol * 0.94, uDetHasDaLat);
  vec2 artUv = clamp((vWallWPos.zx + 80.0) / 160.0, vec2(0.0015), vec2(0.9985));
  vec3 macroLow = texture2D(uMacroTint, artUv).rgb;
  vec3 ratio = clamp(macroLow / vec3(0.20), vec3(0.84), vec3(1.18));
  baseStone *= mix(vec3(1.0), ratio, 0.16 * uMacroTintReady);

  // Subtle ashlar stone courses on sides + carved capstone joint seams on top, synced with plaza tone
  float isSide = 1.0 - step(0.6, awN.y);
  float coordH = alongWall * 1.15;
  float rowIdx = floor(vWallWPos.y * 3.10);
  float rowF = fract(vWallWPos.y * 3.10);
  float colU = coordH * 0.68 + mod(rowIdx, 2.0) * 0.5;
  float colF = fract(colU);
  float mortarH = smoothstep(0.0, 0.10, rowF) * smoothstep(1.0, 0.90, rowF);
  float mortarV = smoothstep(0.0, 0.08, colF) * smoothstep(1.0, 0.92, colF);
  float sideBrickMask = 0.80 + 0.20 * (mortarH * mortarV);
  float sideHash = fract(sin(floor(colU) * 127.1 + rowIdx * 311.7) * 43758.5453);
  float sideVar = 0.94 + 0.12 * sideHash;

  float capJoint = smoothstep(0.0, 0.06, fract(coordH * 0.78)) * smoothstep(1.0, 0.94, fract(coordH * 0.78));
  float topSeam = 0.94 + 0.06 * capJoint;
  float masonryMask = mix(topSeam, sideBrickMask * sideVar, isSide);

  diffuseColor.rgb = baseStone * masonryMask;
}
`
      );
  };
  baseWallMat.customProgramCacheKey = () => 'tam-lo-base-wall-v4';
  attachTamLoFogToMaterial(baseWallMat, fog.uniforms, 'base-walls');
  attachTamLoOcclusionToMaterial(baseWallMat, occlusion.uniforms, 'base-walls');

  const baseWallInst = new THREE.InstancedMesh(baseWallGeo, baseWallMat, Math.max(1, gridProps.baseWalls.length));
  baseWallInst.name = 'tam-lo-base-walls';
  baseWallInst.count = gridProps.baseWalls.length;
  baseWallInst.receiveShadow = true;
  baseWallInst.castShadow = true;

  const baseWallCapInst = new THREE.InstancedMesh(baseWallGeo, baseWallMat, Math.max(1, gridProps.baseWalls.length));
  baseWallCapInst.name = 'tam-lo-base-wall-caps';
  baseWallCapInst.count = gridProps.baseWalls.length;
  baseWallCapInst.receiveShadow = true;

  for (let i = 0; i < gridProps.baseWalls.length; i += 1) {
    const bw = gridProps.baseWalls[i]!;
    const bodyH = bw.height * 0.84;
    const capH = bw.height * 0.16;
    const baseY = tamLoGroundHeight(bw.x, bw.z);

    dummy.position.set(bw.x, baseY, bw.z);
    dummy.rotation.set(0, bw.ry, 0);
    dummy.scale.set(bw.sizeX, bodyH, bw.sizeZ);
    dummy.updateMatrix();
    baseWallInst.setMatrixAt(i, dummy.matrix);
    baseWallInst.setColorAt(i, tempCol.setHex(bw.tintHex));

    dummy.position.set(bw.x, baseY + bodyH, bw.z);
    dummy.scale.set(bw.capSizeX, capH, bw.capSizeZ);
    dummy.updateMatrix();
    baseWallCapInst.setMatrixAt(i, dummy.matrix);
    baseWallCapInst.setColorAt(i, tempCol.setHex(bw.capTintHex));
  }
  baseWallInst.instanceMatrix.needsUpdate = true;
  if (baseWallInst.instanceColor) baseWallInst.instanceColor.needsUpdate = true;
  baseWallCapInst.instanceMatrix.needsUpdate = true;
  if (baseWallCapInst.instanceColor) baseWallCapInst.instanceColor.needsUpdate = true;

  const baseWallPillarInst = new THREE.InstancedMesh(
    wallPillarGeo,
    baseWallMat,
    Math.max(1, gridProps.wallPillars.length)
  );
  baseWallPillarInst.name = 'tam-lo-base-wall-pillars';
  baseWallPillarInst.count = gridProps.wallPillars.length;
  baseWallPillarInst.receiveShadow = true;
  baseWallPillarInst.castShadow = true;
  for (let i = 0; i < gridProps.wallPillars.length; i += 1) {
    const p = gridProps.wallPillars[i]!;
    dummy.position.set(p.x, tamLoGroundHeight(p.x, p.z), p.z);
    dummy.rotation.set(0, p.ry, 0);
    dummy.scale.set(p.sizeXZ, p.height, p.sizeXZ);
    dummy.updateMatrix();
    baseWallPillarInst.setMatrixAt(i, dummy.matrix);
    baseWallPillarInst.setColorAt(i, tempCol.setHex(p.tintHex));
  }
  baseWallPillarInst.instanceMatrix.needsUpdate = true;
  if (baseWallPillarInst.instanceColor) baseWallPillarInst.instanceColor.needsUpdate = true;

  group.add(baseWallInst, baseWallCapInst, baseWallPillarInst);
  geometries.push(baseWallGeo, wallPillarGeo);
  materials.push(baseWallMat);
  totalInstances += baseWallInst.count + baseWallCapInst.count + baseWallPillarInst.count;

  // 4c-ii. Trụ cổng (~0,9m ở e1, e2 và đầu trong e - out*postLength) + tường nối thấp (~0,9m trên sân)
  {
    const gateParts: THREE.BufferGeometry[] = [];
    const pushGatePart = (g: THREE.BufferGeometry, tintHex: number): void => {
      const posAttr = g.getAttribute('position');
      if (posAttr) {
        tempCol.setHex(tintHex);
        const cols = new Float32Array(posAttr.count * 3);
        for (let idx = 0; idx < posAttr.count; idx += 1) {
          cols[idx * 3] = tempCol.r;
          cols[idx * 3 + 1] = tempCol.g;
          cols[idx * 3 + 2] = tempCol.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      }
      gateParts.push(g);
    };

    const addBoxWithCap = (
      cx: number,
      cz: number,
      ry: number,
      lenX: number,
      thickZ: number,
      botY: number,
      topY: number,
      capScale = 1.14,
    ): void => {
      const totalH = topY - botY;
      const capH = 0.18;
      const bodyH = totalH - capH;
      const body = createBeveledBoxGeometry(lenX, bodyH, thickZ, 0.03, 1);
      transformGeometry(body, { x: cx, y: botY + bodyH * 0.5, z: cz, ry });
      pushGatePart(body, 0xf4f4f2);
      const cap = createBeveledBoxGeometry(
        lenX > thickZ * 1.3 ? lenX + 0.04 : lenX * capScale,
        capH,
        thickZ * capScale,
        0.025,
        1,
      );
      transformGeometry(cap, { x: cx, y: botY + bodyH + capH * 0.5, z: cz, ry });
      pushGatePart(cap, 0xe6e6e4);
    };

    for (const ex of baseSpec.exits) {
      const ry = Math.atan2(-ex.out.z, ex.out.x);
      for (const p of [ex.e1, ex.e2]) {
        const qx = p.x - ex.out.x * ex.postLength;
        const qz = p.z - ex.out.z * ex.postLength;
        // Outer square ~0.9m gate post right on plaza edge e1/e2 (grounded from y=-0.02 up to 2.14m)
        addBoxWithCap(p.x, p.z, ry, 0.9, 0.9, -0.02, TAM_LO_BASE_ELEVATION + 1.54);
        // Inner square ~0.9m gate post at e - out * postLength (on 0.6m plaza up to 2.14m)
        addBoxWithCap(qx, qz, ry, 0.9, 0.9, TAM_LO_BASE_ELEVATION - 0.02, TAM_LO_BASE_ELEVATION + 1.54);
        // Connecting ~0.9m low cheek wall (above 0.6m plaza -> top = 1.50m) between the two posts
        addBoxWithCap(
          (p.x + qx) * 0.5,
          (p.z + qz) * 0.5,
          ry,
          ex.postLength,
          0.78,
          -0.02,
          TAM_LO_BASE_ELEVATION + 0.90,
        );
      }
    }

    const gateGeo = mergeNormalized(gateParts);
    for (const gp of gateParts) gp.dispose();
    // One tinted instance like the walls: a plain mesh on the same material makes three.js switch shaders in every frame.
    const gateMesh = new THREE.InstancedMesh(gateGeo, baseWallMat, 1);
    gateMesh.setMatrixAt(0, new THREE.Matrix4());
    gateMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    gateMesh.name = 'tam-lo-base-gate-posts';
    gateMesh.castShadow = true;
    gateMesh.receiveShadow = true;
    group.add(gateMesh);
    geometries.push(gateGeo);
  }

  // 4d. Trang trí 10 bãi quái (bếp lửa trại: vòng đá + củi/than hồng + ngọn lửa phát sáng nhẹ)
  const campStoneMats: THREE.Matrix4[] = [];
  for (const camp of gridProps.camps) {
    for (const st of camp.stones) {
      dummy.position.set(st.x, 0.02, st.z);
      dummy.rotation.set(0, st.ry, 0);
      dummy.scale.set(st.scale, st.scale * 0.72, st.scale * 0.9);
      dummy.updateMatrix();
      campStoneMats.push(dummy.matrix.clone());
    }
  }
  const campStoneInst = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, campStoneMats.length));
  campStoneInst.name = 'tam-lo-camp-stones';
  campStoneInst.count = campStoneMats.length;
  for (let i = 0; i < campStoneMats.length; i += 1) {
    campStoneInst.setMatrixAt(i, campStoneMats[i]!);
    campStoneInst.setColorAt(i, tempCol.setHex(0x7c7b73));
  }
  campStoneInst.instanceMatrix.needsUpdate = true;
  if (campStoneInst.instanceColor) campStoneInst.instanceColor.needsUpdate = true;

  const campEmberGeo = buildCampEmberBedGeometry();
  const campEmberMat = createSurfaceMaterial('generic', {
    color: 0x3b2416,
    emissive: 0xff6a1a,
    emissiveIntensity: 0.75,
    rimStrength: 0,
    specularStrength: 0,
  });
  attachTamLoFogToMaterial(campEmberMat, fog.uniforms, 'camp-embers');

  const campEmberInst = new THREE.InstancedMesh(campEmberGeo, campEmberMat, Math.max(1, gridProps.camps.length));
  campEmberInst.name = 'tam-lo-camp-embers';
  campEmberInst.count = gridProps.camps.length;
  for (let i = 0; i < gridProps.camps.length; i += 1) {
    const camp = gridProps.camps[i]!;
    dummy.position.set(camp.x, 0, camp.z);
    dummy.rotation.set(0, i * 0.8, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    campEmberInst.setMatrixAt(i, dummy.matrix);
  }
  campEmberInst.instanceMatrix.needsUpdate = true;

  const flameCard1 = new THREE.PlaneGeometry(0.84, 1.25, 3, 6);
  flameCard1.translate(0, 0.58, 0);
  const flameCard2 = flameCard1.clone();
  flameCard2.rotateY(Math.PI / 3);
  const flameCard3 = flameCard1.clone();
  flameCard3.rotateY((2 * Math.PI) / 3);
  const campFlameGeo = mergeNormalized([flameCard1, flameCard2, flameCard3]);
  flameCard1.dispose();
  flameCard2.dispose();
  flameCard3.dispose();

  const campPhases = new Float32Array(Math.max(1, gridProps.camps.length));
  gridProps.camps.forEach((c, i) => {
    campPhases[i] = c.phase;
  });
  campFlameGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(campPhases, 1));

  const flameTimeUniform = { value: 0 };
  const campFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  campFlameMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = flameTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uTime;\nvarying vec2 vFlameUv;\nvarying float vFlamePhase;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
vFlameUv = uv;
vFlamePhase = aPhase;
float fh = clamp(uv.y, 0.0, 1.0);
transformed.x += sin(uTime * 5.0 + fh * 4.2 + aPhase) * 0.07 * fh;
transformed.z += cos(uTime * 4.1 + fh * 3.6 + aPhase * 1.5) * 0.05 * fh;
transformed.xz *= mix(1.0, 0.52, fh * fh);
`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform float uTime;
varying vec2 vFlameUv;
varying float vFlamePhase;
`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  float cx = abs(vFlameUv.x - 0.5) * 2.0;
  float y = vFlameUv.y;
  float turb = 0.5 + 0.35 * sin(vFlameUv.x * 7.0 + y * 5.5 - uTime * 4.2 + vFlamePhase)
                   + 0.15 * cos(vFlameUv.x * 11.0 - y * 8.0 + uTime * 5.8 - vFlamePhase);
  float widthMask = mix(0.84, 0.08, pow(y, 0.85));
  float shape = smoothstep(widthMask, widthMask * 0.22, cx + (turb - 0.5) * 0.34 * (0.3 + y));
  float intensity = shape * smoothstep(0.0, 0.15, y) * smoothstep(1.0, 0.48, y) * (0.68 + 0.42 * turb);
  if (intensity < 0.03) discard;
  vec3 outerC = vec3(1.15, 0.28, 0.05);
  vec3 coreC = vec3(1.85, 1.15, 0.35);
  vec3 col = mix(outerC, coreC, smoothstep(0.25, 0.85, intensity) * (1.0 - y * 0.45));
  diffuseColor = vec4(col * intensity, intensity);
}
`
      );
  };
  campFlameMat.customProgramCacheKey = () => 'tam-lo-camp-flame-v1';
  attachTamLoFogToMaterial(campFlameMat, fog.uniforms, 'camp-flames');

  const campFlameInst = new THREE.InstancedMesh(campFlameGeo, campFlameMat, Math.max(1, gridProps.camps.length));
  campFlameInst.name = 'tam-lo-camp-flames';
  campFlameInst.count = gridProps.camps.length;
  campFlameInst.layers.set(2);
  for (let i = 0; i < gridProps.camps.length; i += 1) {
    const camp = gridProps.camps[i]!;
    dummy.position.set(camp.x, 0.10, camp.z);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    campFlameInst.setMatrixAt(i, dummy.matrix);
  }
  campFlameInst.instanceMatrix.needsUpdate = true;

  group.add(campStoneInst, campEmberInst, campFlameInst);
  geometries.push(campEmberGeo, campFlameGeo);
  materials.push(campEmberMat, campFlameMat);
  totalInstances += campStoneInst.count + campEmberInst.count + campFlameInst.count;

  // 4e. Trang trí 2 hang boss: vòng đá tròn bán kính ~5m
  const bossRingGeo = new THREE.RingGeometry(4.72, 5.18, 48);
  bossRingGeo.rotateX(-Math.PI / 2);
  const bossRingMat = createSurfaceMaterial('generic', {
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    color: 0x8f8e84,
    rimStrength: 0.05,
    specularStrength: 0.04,
    shininess: 18,
  });
  attachTamLoFogToMaterial(bossRingMat, fog.uniforms, 'boss-pit-rings');

  const bossRingInst = new THREE.InstancedMesh(bossRingGeo, bossRingMat, Math.max(1, gridProps.bossPits.length));
  bossRingInst.name = 'tam-lo-boss-pit-rings';
  bossRingInst.count = gridProps.bossPits.length;
  bossRingInst.receiveShadow = true;

  const bossRimStoneFlat: Array<{ x: number; z: number; radiusXZ: number; height: number; ry: number; tintHex: number }> = [];
  for (let i = 0; i < gridProps.bossPits.length; i += 1) {
    const pit = gridProps.bossPits[i]!;
    dummy.position.set(pit.x, 0.02, pit.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bossRingInst.setMatrixAt(i, dummy.matrix);
    bossRimStoneFlat.push(...pit.rimStones);
  }
  bossRingInst.instanceMatrix.needsUpdate = true;

  const bossPitStoneInst = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, bossRimStoneFlat.length));
  bossPitStoneInst.name = 'tam-lo-boss-pit-stones';
  bossPitStoneInst.count = bossRimStoneFlat.length;
  bossPitStoneInst.receiveShadow = true;
  for (let i = 0; i < bossRimStoneFlat.length; i += 1) {
    const st = bossRimStoneFlat[i]!;
    dummy.position.set(st.x, -0.05, st.z);
    dummy.rotation.set(0, st.ry, 0);
    dummy.scale.set(st.radiusXZ, st.height, st.radiusXZ);
    dummy.updateMatrix();
    bossPitStoneInst.setMatrixAt(i, dummy.matrix);
    bossPitStoneInst.setColorAt(i, tempCol.setHex(st.tintHex));
  }
  bossPitStoneInst.instanceMatrix.needsUpdate = true;
  if (bossPitStoneInst.instanceColor) bossPitStoneInst.instanceColor.needsUpdate = true;

  group.add(bossRingInst, bossPitStoneInst);
  geometries.push(bossRingGeo);
  materials.push(bossRingMat);
  totalInstances += bossRingInst.count + bossPitStoneInst.count;

  // 5. Bụi (đọc từ TAM_LO_BUSHES): cỏ lau dày (buildGrassTuftGeometry) + thân trúc mảnh, mờ khi người chơi đứng trong bụi
  const bushRng = makeTamLoRng(16082026);
  const bushTuftGeo = buildGrassTuftGeometry();
  const bambooGeo = buildBambooStalkGeometry();
  const grassTimeUniform = { value: 0 };

  const makeFoliageMaterial = (transparent: boolean, tag: string, swayHeight: number): THREE.MeshToonMaterial => {
    const mat = createSurfaceMaterial('generic', {
      map: null,
      normalMap: null,
      aoMap: null,
      color: 0xffffff,
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent,
      opacity: transparent ? TAM_LO_BUSH_FADE_OPACITY : 1.0,
      rimStrength: 0.06,
      specularStrength: 0,
      shininess: 12,
    });
    mat.depthWrite = !transparent;
    mat.forceSinglePass = true;
    mat.customProgramCacheKey = () => `tam-lo-${tag}-${transparent ? 'fade' : 'solid'}-v2`;
    mat.onBeforeCompile = (shader) => {
      patchSurfaceToonShader(shader, mat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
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
  float swayAmt = pow(clamp(transformed.y / ${swayHeight.toFixed(2)}, 0.0, 1.0), 1.35);
  float phase = uTamLoGrassTime * 2.1 + bWPos.x * 0.65 + bWPos.z * 0.55;
  transformed.x += sin(phase) * 0.11 * swayAmt;
  transformed.z += cos(phase * 0.83) * 0.08 * swayAmt;
}
`
        );
    };
    attachTamLoFogToMaterial(mat, fog.uniforms, `${tag}-${transparent ? 'fade' : 'solid'}`, true);
    if (!transparent) {
      attachTamLoOcclusionToMaterial(mat, occlusion.uniforms, `${tag}-solid`);
    }
    return mat;
  };

  const bushSolidMat = makeFoliageMaterial(false, 'bush', 1.2);
  const bushFadedMat = makeFoliageMaterial(true, 'bush', 1.2);
  const bambooSolidMat = makeFoliageMaterial(false, 'bamboo', 2.25);
  const bambooFadedMat = makeFoliageMaterial(true, 'bamboo', 2.25);

  const tuftMatricesPerBush: THREE.Matrix4[][] = [];
  const bambooMatricesPerBush: THREE.Matrix4[][] = [];
  let totalTufts = 0;
  let totalBamboo = 0;
  let maxTuftsInSingleBush = 1;
  let maxBambooInSingleBush = 1;
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    const bush = TAM_LO_BUSHES[bi]!;
    const tufts: THREE.Matrix4[] = [];
    const bamboos: THREE.Matrix4[] = [];

    for (let ci = 0; ci < bush.circles.length; ci += 1) {
      const c = bush.circles[ci]!;
      const countForCircle = 24;
      for (let k = 0; k < countForCircle; k += 1) {
        const radial = Math.sqrt(bushRng()) * Math.max(0.4, c.r - 0.25);
        const theta = bushRng() * Math.PI * 2;
        const tx = c.x + Math.cos(theta) * radial;
        const tz = c.z + Math.sin(theta) * radial;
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
        const scY = 0.90 + bushRng() * 0.28;
        dummy.position.set(tx, tamLoGroundHeight(tx, tz), tz);
        dummy.rotation.set((bushRng() - 0.5) * 0.14, bushRng() * Math.PI * 2, (bushRng() - 0.5) * 0.14);
        dummy.scale.set(scXZ, scY, scXZ);
        dummy.updateMatrix();
        tufts.push(dummy.matrix.clone());
      }

      const bambooCount = 6;
      for (let b = 0; b < bambooCount; b += 1) {
        const radial = Math.sqrt(bushRng()) * Math.max(0.3, c.r - 0.4);
        const theta = bushRng() * Math.PI * 2;
        const bx = c.x + Math.cos(theta) * radial;
        const bz = c.z + Math.sin(theta) * radial;
        let inPrevCircle = false;
        for (let pj = 0; pj < ci; pj += 1) {
          const pc = bush.circles[pj]!;
          if (Math.hypot(bx - pc.x, bz - pc.z) < pc.r * 0.72) {
            inPrevCircle = true;
            break;
          }
        }
        if (inPrevCircle) continue;
        const bScale = 0.85 + bushRng() * 0.35;
        dummy.position.set(bx, tamLoGroundHeight(bx, bz), bz);
        dummy.rotation.set((bushRng() - 0.5) * 0.08, bushRng() * Math.PI * 2, (bushRng() - 0.5) * 0.08);
        dummy.scale.set(bScale, 0.9 + bushRng() * 0.3, bScale);
        dummy.updateMatrix();
        bamboos.push(dummy.matrix.clone());
      }
    }

    tuftMatricesPerBush.push(tufts);
    bambooMatricesPerBush.push(bamboos);
    totalTufts += tufts.length;
    totalBamboo += bamboos.length;
    if (tufts.length > maxTuftsInSingleBush) maxTuftsInSingleBush = tufts.length;
    if (bamboos.length > maxBambooInSingleBush) maxBambooInSingleBush = bamboos.length;
  }

  const bushSolidInst = new THREE.InstancedMesh(bushTuftGeo, bushSolidMat, Math.max(1, totalTufts));
  bushSolidInst.name = 'tam-lo-bushes-solid';
  bushSolidInst.count = totalTufts;
  bushSolidInst.receiveShadow = true;

  const bushFadedInst = new THREE.InstancedMesh(bushTuftGeo, bushFadedMat, maxTuftsInSingleBush);
  bushFadedInst.name = 'tam-lo-bushes-faded';
  bushFadedInst.count = 0;
  bushFadedInst.renderOrder = 4;
  bushFadedInst.frustumCulled = false;

  const bambooSolidInst = new THREE.InstancedMesh(bambooGeo, bambooSolidMat, Math.max(1, totalBamboo));
  bambooSolidInst.name = 'tam-lo-bamboo-solid';
  bambooSolidInst.count = totalBamboo;
  bambooSolidInst.receiveShadow = true;

  const bambooFadedInst = new THREE.InstancedMesh(bambooGeo, bambooFadedMat, maxBambooInSingleBush);
  bambooFadedInst.name = 'tam-lo-bamboo-faded';
  bambooFadedInst.count = 0;
  bambooFadedInst.renderOrder = 4;
  bambooFadedInst.frustumCulled = false;

  const bushRanges: Array<{ readonly start: number; readonly count: number }> = [];
  const bambooRanges: Array<{ readonly start: number; readonly count: number }> = [];
  let cursor = 0;
  let bCursor = 0;
  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    const mats = tuftMatricesPerBush[bi]!;
    bushRanges.push({ start: cursor, count: mats.length });
    for (let j = 0; j < mats.length; j += 1) {
      bushSolidInst.setMatrixAt(cursor + j, mats[j]!);
    }
    cursor += mats.length;

    const bmats = bambooMatricesPerBush[bi]!;
    bambooRanges.push({ start: bCursor, count: bmats.length });
    for (let j = 0; j < bmats.length; j += 1) {
      bambooSolidInst.setMatrixAt(bCursor + j, bmats[j]!);
    }
    bCursor += bmats.length;
  }
  bushSolidInst.instanceMatrix.needsUpdate = true;
  bambooSolidInst.instanceMatrix.needsUpdate = true;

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
      const prevBRange = bambooRanges[activeFadedBush]!;
      const prevBMats = bambooMatricesPerBush[activeFadedBush]!;
      for (let j = 0; j < prevBRange.count; j += 1) {
        bambooSolidInst.setMatrixAt(prevBRange.start + j, prevBMats[j]!);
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

      const nextBRange = bambooRanges[next]!;
      const nextBMats = bambooMatricesPerBush[next]!;
      for (let j = 0; j < nextBRange.count; j += 1) {
        bambooSolidInst.setMatrixAt(nextBRange.start + j, zeroMat);
        bambooFadedInst.setMatrixAt(j, nextBMats[j]!);
      }
      bambooFadedInst.count = nextBRange.count;
      bambooFadedInst.instanceMatrix.needsUpdate = true;
    } else {
      bushFadedInst.count = 0;
      bambooFadedInst.count = 0;
    }
    bushSolidInst.instanceMatrix.needsUpdate = true;
    bambooSolidInst.instanceMatrix.needsUpdate = true;
    activeFadedBush = next;
  };

  group.add(bushSolidInst, bushFadedInst, bambooSolidInst, bambooFadedInst);
  geometries.push(bushTuftGeo, bambooGeo);
  materials.push(bushSolidMat, bushFadedMat, bambooSolidMat, bambooFadedMat);
  totalInstances += totalTufts + totalBamboo;

  // 21a: river-bank decor: small pebbles and short reed tufts (< 0.4m) along both shores. Decor only, no collision.
  const shoreDecor = buildTamLoShoreDecor();
  const reedMat = makeFoliageMaterial(false, 'reed', 0.4);
  const reedInst = new THREE.InstancedMesh(bushTuftGeo, reedMat, Math.max(1, shoreDecor.reeds.length));
  reedInst.name = 'tam-lo-shore-reeds';
  reedInst.count = shoreDecor.reeds.length;
  for (let i = 0; i < shoreDecor.reeds.length; i += 1) {
    const d = shoreDecor.reeds[i]!;
    dummy.position.set(d.x, tamLoGroundHeight(d.x, d.z) - 0.02, d.z);
    dummy.rotation.set(0, d.ry, 0);
    dummy.scale.set(d.scale * 1.2, d.scale, d.scale * 1.2);
    dummy.updateMatrix();
    reedInst.setMatrixAt(i, dummy.matrix);
    reedInst.setColorAt(i, tempCol.setHex(d.tintHex));
  }
  reedInst.instanceMatrix.needsUpdate = true;
  if (reedInst.instanceColor) reedInst.instanceColor.needsUpdate = true;
  const pebbleInst = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, shoreDecor.pebbles.length));
  pebbleInst.name = 'tam-lo-shore-pebbles';
  pebbleInst.count = shoreDecor.pebbles.length;
  for (let i = 0; i < shoreDecor.pebbles.length; i += 1) {
    const d = shoreDecor.pebbles[i]!;
    dummy.position.set(d.x, tamLoGroundHeight(d.x, d.z) - 0.03, d.z);
    dummy.rotation.set(0, d.ry, 0);
    dummy.scale.set(d.scale, d.scale * 0.55, d.scale * 0.8);
    dummy.updateMatrix();
    pebbleInst.setMatrixAt(i, dummy.matrix);
    pebbleInst.setColorAt(i, tempCol.setHex(d.tintHex));
  }
  pebbleInst.instanceMatrix.needsUpdate = true;
  if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
  group.add(reedInst, pebbleInst);
  materials.push(reedMat);
  totalInstances += reedInst.count + pebbleInst.count;

  // Freeze static arena matrices for rendering performance (faded bush meshes use count/matrix updates)
  group.traverse((obj) => {
    if (obj === bushFadedInst || obj === bambooFadedInst) return;
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  });

  let groundLite = false;
  const groundNormalMap = groundMat.normalMap;
  const tamLoEnv: TamLoSceneEnv = {
    fogUniforms: fog.uniforms,
    occlusionUniforms: occlusion.uniforms,
    syncVision(world: World, viewerTeam: TeamId, localBushIdx: number, deltaSeconds: number): void {
      fog.update(world, viewerTeam, deltaSeconds);
      setLocalPlayerBush(localBushIdx);
    },
    prepare(renderer: THREE.WebGLRenderer, lite: boolean): void {
      if (lite !== groundLite) {
        groundLite = lite;
        const defines = { ...groundMat.defines };
        if (lite) defines.TL_LITE = '';
        else delete defines.TL_LITE;
        groundMat.defines = defines;
        groundMat.normalMap = lite ? null : groundNormalMap;
        groundMat.needsUpdate = true;
      }
      groundBaker.run(renderer, `${terrainUniforms.uMacroTintReady.value}`);
      if (treeImpostorAtlas?.needsBake()) {
        let root: THREE.Object3D = group;
        while (root.parent) root = root.parent;
        treeImpostorAtlas.bake(renderer, root);
      }
    },
    invalidate(): void {
      groundBaker.invalidate();
      treeImpostorAtlas?.invalidate();
    },
    updateOcclusion(heroPos, isAlive, camera, deltaSeconds): void {
      if (camera && treeImpostorAtlas) {
        camera.updateMatrixWorld();
        treeImpostorAtlas.setCameraYaw(extractCameraYaw(camera, treeImpostorAtlas.bakeYaw));
      }
      occlusion.update({
        heroPos,
        isAlive,
        camera,
        dt: deltaSeconds,
      });
    },
  };
  group.userData.tamLoEnv = tamLoEnv;
  group.userData.tamLoInstanceCount = totalInstances;
  group.userData.tamLoMaxInstances = TAM_LO_MAX_ARENA_INSTANCES;

  return {
    group,
    update(elapsedSeconds: number): void {
      grassTimeUniform.value = elapsedSeconds;
      waterTimeUniform.value = elapsedSeconds;
      flameTimeUniform.value = elapsedSeconds;
      const pulse = 0.72 + Math.sin(elapsedSeconds * 3.0) * 0.18;
      for (const m of animatedRings) {
        m.opacity = pulse;
      }
    },
    dispose(): void {
      disposed = true;
      fog.dispose();
      groundBaker.dispose();
      terrainMasks.dispose();
      for (const t of ownedTextures) t.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const d of disposers) d();
    },
  };
}
